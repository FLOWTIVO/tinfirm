//! Outbound message buffer that survives reconnects (docs/archive/v1/CONVENTIONS.md §15.4 step 11).
//!
//! Per run, it keeps `run.accepted`, the run's events, its `run.git.revoked` confirmations
//! (ADR-0116) and `run.finished` in order. While the
//! connection is down, events accumulate (at most 10 000 per run; LOG events are dropped
//! first). After a reconnect the unsent items are flushed, together with a window of the
//! most recently sent ones, because frames written just before a connection died may never
//! have reached the server. The server drops duplicates by `(runId, seq)`.
//!
//! The protocol has no ack of `run.finished`, so a finished run stays here, listed in
//! `hello.activeRuns` and its end written again after every reconnect, until its finish was
//! written on a connection that then stayed up for the retention ([`DEFAULT_FINISHED_RETENTION`],
//! `TINFIRM_RUNNER_FINISHED_RETENTION`). Time without a connection does not count: a finish
//! that a dying connection, or a server that went down, may have lost is still here when the
//! host reconnects, however long that takes, and the server ends the run with it.
//!
//! The connection takes one message at a time ([`Outbox::take_next`]) and writes it before
//! it takes the next, so what it has not written stays here, and a heartbeat can go out
//! between two messages (`run.heartbeat` is not part of any run's order).

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tinfirm_protocol::{ActiveRun, Message, RunAccepted, RunEvent, RunFinished, RunGitRevoked};
use tokio::sync::Notify;
use uuid::Uuid;

use crate::util::lock;

pub const MAX_BUFFERED_EVENTS_PER_RUN: usize = 10_000;
/// Already-sent items per run that are sent again after a reconnect.
pub const RESEND_WINDOW: usize = 500;
/// How long a finished run stays in `hello.activeRuns` by default once its `run.finished` was
/// written, counting only time on a connection: longer than the server's reconnect grace
/// (2 minutes) and the host's silence limit (45 s), so that a finish lost in a dying
/// connection, or with a server that restarted, is delivered again.
pub const DEFAULT_FINISHED_RETENTION: Duration = Duration::from_secs(180);
/// The longest a refused event holds its run back (`retryAfterMs` is at most a minute).
pub const MAX_RETRY_HOLD: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
enum Item {
    Accepted {
        msg: RunAccepted,
        sent_once: bool,
    },
    Event(RunEvent),
    /// A `run.git.revoked`: never dropped by the cap, and written again after a reconnect
    /// while it is in the window, as an event is.
    Revoked(RunGitRevoked),
    Finished(RunFinished),
}

#[derive(Debug)]
struct RunQueue {
    run_id: Uuid,
    epoch: i64,
    items: VecDeque<Item>,
    next_unsent: usize,
    last_seq: u64,
    dropped: u64,
    event_items: usize,
    finished_pushed: bool,
    finished_sent_at: Option<Instant>,
    /// `run.event.retry`: the run's items wait until then, after the server refused one of
    /// its events for its rates ([`Outbox::retry_event`]).
    held_until: Option<Instant>,
    /// How many of the unsent items, from `next_unsent` on, are events the server refused
    /// and that go out again first, in the order of their refusals.
    retries_ahead: usize,
}

#[derive(Debug, Default)]
struct Inner {
    control: VecDeque<Message>,
    runs: Vec<RunQueue>,
    /// The run whose turn it is in [`Outbox::take_next`] (round robin).
    turn: usize,
    /// When the connection ended; `None` while connected (or before the first connection).
    /// Time from then on does not count towards a finished run's retention.
    disconnected_at: Option<Instant>,
    /// The executions forgotten since [`Outbox::take_forgotten`] last took them, by run and
    /// epoch: a finished one whose end can no longer be lost, or one that another execution of
    /// its run replaced or that was dropped (its end no longer matters).
    forgotten: Vec<(Uuid, i64)>,
    /// The finished executions whose end was written on a connection that the server closed
    /// in order after it ([`Outbox::closed_in_order`]), by run and epoch.
    delivered_at_the_close: Vec<(Uuid, i64)>,
}

#[derive(Debug)]
pub struct Outbox {
    inner: Mutex<Inner>,
    notify: Notify,
    /// How often [`Outbox::take_next`] was asked (tests only).
    #[cfg(test)]
    pub(crate) takes: std::sync::atomic::AtomicU64,
    /// How long a finished run is kept once its finish was written, on a connection.
    retention: Duration,
}

impl Default for Outbox {
    fn default() -> Outbox {
        Outbox::with_retention(DEFAULT_FINISHED_RETENTION)
    }
}

impl Outbox {
    pub fn new() -> Outbox {
        Outbox::default()
    }

    /// An outbox that keeps a finished run for `retention` of connected time after its finish
    /// was written.
    pub fn with_retention(retention: Duration) -> Outbox {
        Outbox {
            inner: Mutex::default(),
            notify: Notify::new(),
            #[cfg(test)]
            takes: std::sync::atomic::AtomicU64::new(0),
            retention,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        lock(&self.inner)
    }

    /// Wakes the connection writer.
    pub async fn notified(&self) {
        self.notify.notified().await
    }

    /// A message that is not tied to a run's ordering (rejections, credential status, errors).
    pub fn push_control(&self, message: Message) {
        self.lock().control.push_back(message);
        self.notify.notify_one();
    }

    /// Drops the control messages that are not yet written and fail `keep` (answers that
    /// belong to a connection that has ended).
    pub fn retain_control(&self, keep: impl Fn(&Message) -> bool) {
        self.lock().control.retain(|m| keep(m));
    }

    /// Starts the queue of a run with its `run.accepted`.
    pub fn open_run(&self, accepted: RunAccepted) {
        let mut inner = self.lock();
        inner.replace(accepted.run_id, accepted.epoch);
        let (run_id, epoch) = (accepted.run_id, accepted.epoch);
        let first = Item::Accepted {
            msg: accepted,
            sent_once: false,
        };
        inner
            .runs
            .push(RunQueue::new(run_id, epoch, VecDeque::from([first]), 0));
        drop(inner);
        self.notify.notify_one();
    }

    /// Starts the queue of a run that this host takes back after a restart (ADR-0101): the
    /// server has its `run.accepted` and its events up to `last_seq` from the earlier process,
    /// and `hello.activeRuns` lists it.
    pub fn resume_run(&self, run_id: Uuid, epoch: i64, last_seq: u64) {
        let mut inner = self.lock();
        inner.replace(run_id, epoch);
        inner
            .runs
            .push(RunQueue::new(run_id, epoch, VecDeque::new(), last_seq));
        drop(inner);
        self.notify.notify_one();
    }

    /// Sends `run.accepted` again (duplicate `run.assign` for the same epoch), if that
    /// execution was accepted: one still being admitted answers once it is decided.
    pub fn reaccept(&self, run_id: Uuid, epoch: i64) {
        let mut inner = self.lock();
        if inner
            .runs
            .iter()
            .any(|q| q.run_id == run_id && q.epoch == epoch)
        {
            inner
                .control
                .push_back(Message::RunAccepted(RunAccepted { run_id, epoch }));
        }
        drop(inner);
        self.notify.notify_one();
    }

    pub fn push_event(&self, event: RunEvent) {
        let mut inner = self.lock();
        let Some(q) = inner
            .runs
            .iter_mut()
            .find(|q| q.run_id == event.run_id && q.epoch == event.epoch)
        else {
            tracing::debug!(run_id = %event.run_id, epoch = event.epoch, "event of a stale or unknown execution dropped");
            return;
        };
        q.last_seq = q.last_seq.max(event.seq);
        q.items.push_back(Item::Event(event));
        q.event_items += 1;
        q.enforce_cap();
        drop(inner);
        self.notify.notify_one();
    }

    pub fn push_finished(&self, finished: RunFinished) {
        let mut inner = self.lock();
        if let Some(q) = inner
            .runs
            .iter_mut()
            .find(|q| q.run_id == finished.run_id && q.epoch == finished.epoch)
        {
            q.finished_pushed = true;
            q.items.push_back(Item::Finished(finished));
        }
        drop(inner);
        self.notify.notify_one();
    }

    /// Queues a `run.git.revoked` in its execution's order (ADR-0116). `false` when the outbox
    /// has no queue of that execution yet (the run is still being admitted): the caller keeps
    /// it until the queue opens. A run whose end is queued already confirms nothing more: the
    /// frame is dropped, and `true` is returned.
    pub fn push_revoked(&self, revoked: RunGitRevoked) -> bool {
        let mut inner = self.lock();
        let Some(q) = inner
            .runs
            .iter_mut()
            .find(|q| q.run_id == revoked.run_id && q.epoch == revoked.epoch)
        else {
            return false;
        };
        if q.finished_pushed {
            tracing::debug!(run_id = %revoked.run_id, epoch = revoked.epoch, "run.git.revoked after the run's end dropped");
            return true;
        }
        q.items.push_back(Item::Revoked(revoked));
        drop(inner);
        self.notify.notify_one();
        true
    }

    /// Forgets one execution (stale epoch: the server wants nothing more from it).
    pub fn drop_run(&self, run_id: Uuid, epoch: i64) {
        let mut inner = self.lock();
        let before = inner.runs.len();
        inner
            .runs
            .retain(|q| !(q.run_id == run_id && q.epoch == epoch));
        if inner.runs.len() != before {
            inner.forgotten.push((run_id, epoch));
        }
    }

    /// `true` while the outbox still holds a run (executing or recently finished).
    pub fn knows_run(&self, run_id: Uuid) -> bool {
        self.lock().runs.iter().any(|q| q.run_id == run_id)
    }

    /// The next message to write, marked as written: control messages first, then any run's
    /// `run.accepted` (the server takes an assignment back after 10 s without one), then the
    /// runs' items in turn, one run after the other. Each run's own items keep their order.
    pub fn take_next(&self) -> Option<Message> {
        #[cfg(test)]
        self.takes
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut inner = self.lock();
        if let Some(message) = inner.control.pop_front() {
            return Some(message);
        }
        let now = Instant::now();
        if let Some(q) = inner.runs.iter_mut().find(|q| q.accepted_unsent()) {
            return q.take_next(now);
        }
        let count = inner.runs.len();
        for i in 0..count {
            let index = (inner.turn + i) % count;
            if let Some(message) = inner.runs[index].take_next(now) {
                inner.turn = (index + 1) % count;
                return Some(message);
            }
        }
        None
    }

    /// [`tinfirm_protocol::feature::RUN_EVENT_RETRY`]: the server refused the event `seq` of
    /// the execution `(run_id, epoch)` for its rates, and takes it again after `hold`. The event
    /// goes out again before the run's later items, which wait until then, so that a rate
    /// refuses none of the run's events for good. `false` when the event is no longer here
    /// (another execution, or dropped by the run's cap): then it is lost, and the server's
    /// timeline shows where.
    pub fn retry_event(&self, run_id: Uuid, epoch: i64, seq: u64, hold: Duration) -> bool {
        let until = Instant::now() + hold.min(MAX_RETRY_HOLD);
        let mut inner = self.lock();
        inner
            .runs
            .iter_mut()
            .find(|q| q.run_id == run_id && q.epoch == epoch)
            .is_some_and(|q| q.requeue_event(seq, until))
    }

    /// When the earliest hold of a run with items still to write ends ([`Outbox::retry_event`]):
    /// until then [`Outbox::take_next`] answers none of its items, and a writer with nothing
    /// else to write waits for this time or a wake, never in a loop. A hold that ended since
    /// `take_next` last looked is in the past, so the writer looks again at once: its next
    /// `take_next` clears it.
    pub fn next_release(&self) -> Option<Instant> {
        self.lock()
            .runs
            .iter()
            .filter(|q| q.next_unsent < q.items.len())
            .filter_map(|q| q.held_until)
            .min()
    }

    /// Wakes the connection writer, as a new item does (the end of a run's hold).
    pub fn wake(&self) {
        self.notify.notify_one();
    }

    /// The connection ended: until the next `welcome` no time counts towards the retention of
    /// finished runs, whose end may have been lost with the connection.
    pub fn on_disconnect(&self) {
        self.on_disconnect_at(Instant::now());
    }

    fn on_disconnect_at(&self, now: Instant) {
        self.lock().disconnected_at.get_or_insert(now);
    }

    /// After a new `welcome`: rewind each run so that the last [`RESEND_WINDOW`] sent items
    /// go out again. Nothing is forgotten here: a finished run's end is the last item of its
    /// queue, so it is always in the window and written again, and its retention counts from
    /// that write on this connection.
    pub fn on_reconnect(&self) {
        let mut inner = self.lock();
        inner.disconnected_at = None;
        for q in &mut inner.runs {
            q.next_unsent = q.next_unsent.saturating_sub(RESEND_WINDOW);
            q.finished_sent_at = None;
            // The replay of a reconnect passes the server's rates (its allowance at `hello`).
            q.held_until = None;
            q.retries_ahead = 0;
        }
    }

    /// `hello.activeRuns`: the runs that execute, and the finished ones whose end may not have
    /// reached the server (see [`Outbox::holds_runs`]).
    pub fn active_runs(&self) -> Vec<ActiveRun> {
        self.active_runs_at(Instant::now())
    }

    fn active_runs_at(&self, now: Instant) -> Vec<ActiveRun> {
        let mut inner = self.lock();
        inner.gc(now, self.retention);
        inner
            .runs
            .iter()
            .map(|q| ActiveRun {
                run_id: q.run_id,
                epoch: q.epoch,
                last_seq: q.last_seq,
            })
            .collect()
    }

    /// `true` while a run is executing, or finished and its end not yet written on a connection
    /// that then stayed up for the retention: that end is written again after a reconnect.
    pub fn holds_runs(&self) -> bool {
        self.holds_runs_at(Instant::now())
    }

    fn holds_runs_at(&self, now: Instant) -> bool {
        let mut inner = self.lock();
        inner.gc(now, self.retention);
        !inner.runs.is_empty()
    }

    /// The executions that the outbox forgot since the last call, by run and epoch: finished
    /// ones as the retention allows (their end was written on a connection that then stayed up
    /// for the retention), and ones that another execution of the run replaced or that were
    /// dropped.
    pub fn take_forgotten(&self) -> Vec<(Uuid, i64)> {
        let mut inner = self.lock();
        inner.gc(Instant::now(), self.retention);
        std::mem::take(&mut inner.forgotten)
    }

    /// The finished executions whose `run.finished` has been written (on this connection or on
    /// one that broke after it: what was written counts as sent), by run and epoch.
    pub fn finished_written(&self) -> Vec<(Uuid, i64)> {
        self.lock()
            .runs
            .iter()
            .filter(|q| q.finished_pushed && q.next_unsent >= q.items.len())
            .map(|q| (q.run_id, q.epoch))
            .collect()
    }

    /// The connection ended with the server's answer to the host's close, which the server
    /// sends only once it has read every frame before it: the end of each finished execution
    /// written by then is delivered. A connection that broke, or a close that the server did
    /// not answer, proves nothing: the server may have lost what it had not handled.
    pub fn closed_in_order(&self) {
        let written = self.finished_written();
        self.lock().delivered_at_the_close.extend(written);
    }

    /// The finished executions whose end an orderly close delivered ([`Outbox::closed_in_order`])
    /// since the last call, by run and epoch.
    pub fn take_delivered_at_the_close(&self) -> Vec<(Uuid, i64)> {
        std::mem::take(&mut self.lock().delivered_at_the_close)
    }

    /// `true` when nothing is waiting to be written.
    pub fn is_drained(&self) -> bool {
        let inner = self.lock();
        inner.control.is_empty() && inner.runs.iter().all(|q| q.next_unsent >= q.items.len())
    }

    /// `true` when every run's finish has been written.
    pub fn all_finished_sent(&self) -> bool {
        let inner = self.lock();
        inner
            .runs
            .iter()
            .all(|q| q.finished_pushed && q.next_unsent >= q.items.len())
    }

    /// Number of events dropped because a run's buffer was full.
    pub fn dropped(&self, run_id: Uuid) -> u64 {
        self.lock()
            .runs
            .iter()
            .find(|q| q.run_id == run_id)
            .map(|q| q.dropped)
            .unwrap_or(0)
    }

    #[cfg(test)]
    fn buffered(&self, run_id: Uuid) -> usize {
        self.lock()
            .runs
            .iter()
            .find(|q| q.run_id == run_id)
            .map(|q| {
                q.items
                    .iter()
                    .filter(|i| matches!(i, Item::Event(_)))
                    .count()
            })
            .unwrap_or(0)
    }
}

impl Inner {
    /// Forgets the finished runs whose end was written on a connection that then stayed up for
    /// `retention`. While disconnected, the connection's time ended with it.
    fn gc(&mut self, now: Instant, retention: Duration) {
        let connected_until = self.disconnected_at.unwrap_or(now);
        let forgotten = &mut self.forgotten;
        self.runs.retain(|q| {
            let done = q.finished_pushed
                && q.next_unsent >= q.items.len()
                && q.finished_sent_at
                    .is_some_and(|t| connected_until.saturating_duration_since(t) > retention);
            if done {
                forgotten.push((q.run_id, q.epoch));
            }
            !done
        });
    }

    /// A new queue of `run_id` at `epoch` takes the place of the run's queue: one of another
    /// epoch is forgotten, its end no longer matters (the server gave the run to the new one).
    fn replace(&mut self, run_id: Uuid, epoch: i64) {
        let forgotten = &mut self.forgotten;
        self.runs.retain(|q| {
            if q.run_id != run_id {
                return true;
            }
            if q.epoch != epoch {
                forgotten.push((q.run_id, q.epoch));
            }
            false
        });
    }
}

impl RunQueue {
    /// A queue that has sent none of its items; `last_seq` is the run's last event so far.
    fn new(run_id: Uuid, epoch: i64, items: VecDeque<Item>, last_seq: u64) -> RunQueue {
        RunQueue {
            run_id,
            epoch,
            items,
            next_unsent: 0,
            last_seq,
            dropped: 0,
            event_items: 0,
            finished_pushed: false,
            finished_sent_at: None,
            held_until: None,
            retries_ahead: 0,
        }
    }

    /// `true` when `run.accepted` is the next item and has never been written.
    fn accepted_unsent(&self) -> bool {
        self.next_unsent == 0
            && matches!(
                self.items.front(),
                Some(Item::Accepted {
                    sent_once: false,
                    ..
                })
            )
    }

    /// The next item that is not written yet; `run.accepted` is written only once, also
    /// after a reconnect.
    fn take_next(&mut self, now: Instant) -> Option<Message> {
        match self.held_until {
            Some(until) if now < until => return None,
            Some(_) => self.held_until = None,
            None => {}
        }
        while let Some(item) = self.items.get_mut(self.next_unsent) {
            self.next_unsent += 1;
            self.retries_ahead = self.retries_ahead.saturating_sub(1);
            match item {
                Item::Accepted { msg, sent_once } => {
                    if !*sent_once {
                        *sent_once = true;
                        return Some(Message::RunAccepted(msg.clone()));
                    }
                }
                Item::Event(e) => return Some(Message::RunEvent(e.clone())),
                Item::Revoked(r) => return Some(Message::RunGitRevoked(r.clone())),
                Item::Finished(f) => {
                    self.finished_sent_at.get_or_insert(now);
                    return Some(Message::RunFinished(f.clone()));
                }
            }
        }
        None
    }

    /// Puts the refused event `seq` back among the unsent items, after the refused ones before
    /// it, and holds the run until `until`. An event that is still unsent only holds the run.
    fn requeue_event(&mut self, seq: u64, until: Instant) -> bool {
        let Some(i) = self
            .items
            .iter()
            .position(|item| matches!(item, Item::Event(e) if e.seq == seq))
        else {
            return false;
        };
        if i < self.next_unsent {
            let Some(item) = self.items.remove(i) else {
                return false;
            };
            self.next_unsent -= 1;
            let at = (self.next_unsent + self.retries_ahead).min(self.items.len());
            self.items.insert(at, item);
            self.retries_ahead += 1;
        }
        self.held_until = Some(self.held_until.map_or(until, |held| held.max(until)));
        true
    }

    fn enforce_cap(&mut self) {
        while self.event_items > MAX_BUFFERED_EVENTS_PER_RUN {
            // 1. the oldest item that was already written;
            let victim = (0..self.next_unsent)
                .find(|&i| matches!(self.items[i], Item::Event(_)))
                // 2. the oldest unsent LOG event;
                .or_else(|| {
                    (self.next_unsent..self.items.len())
                        .find(|&i| matches!(&self.items[i], Item::Event(e) if e.event.is_log()))
                })
                // 3. the oldest unsent event.
                .or_else(|| {
                    (self.next_unsent..self.items.len())
                        .find(|&i| matches!(self.items[i], Item::Event(_)))
                });
            let Some(i) = victim else { break };
            self.items.remove(i);
            self.event_items -= 1;
            if i < self.next_unsent {
                self.next_unsent -= 1;
            } else {
                self.dropped += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use tinfirm_protocol::{EventPayload, LogLevel, LogPayload, Outcome, TextPayload};

    fn event(run_id: Uuid, seq: u64, log: bool) -> RunEvent {
        RunEvent {
            run_id,
            epoch: 1,
            seq,
            at: Utc::now(),
            event: if log {
                EventPayload::Log(LogPayload {
                    level: LogLevel::Debug,
                    message: "l".into(),
                })
            } else {
                EventPayload::AgentMessage(TextPayload { text: "m".into() })
            },
        }
    }

    fn finished(run_id: Uuid, last_seq: u64) -> RunFinished {
        RunFinished {
            run_id,
            epoch: 1,
            outcome: Outcome::Succeeded,
            last_seq,
            failure_class: None,
            failure_message: None,
            summary: None,
            result: None,
            session_id: None,
            git: None,
            usage: None,
            artifacts: vec![],
            resumed: None,
            resume_outcome: None,
            session_bundle: None,
        }
    }

    /// Everything the connection would write now, in order.
    fn take_all(outbox: &Outbox) -> Vec<Message> {
        std::iter::from_fn(|| outbox.take_next()).collect()
    }

    /// `(runId, seq)` of the events among `messages`.
    fn event_ids(messages: &[Message]) -> Vec<(Uuid, u64)> {
        messages
            .iter()
            .filter_map(|m| match m {
                Message::RunEvent(e) => Some((e.run_id, e.seq)),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn a_finished_run_that_the_outbox_forgets_is_named_once() {
        let outbox = Outbox::with_retention(Duration::ZERO);
        let (done, running) = (Uuid::new_v4(), Uuid::new_v4());
        for run in [done, running] {
            outbox.open_run(RunAccepted {
                run_id: run,
                epoch: 1,
            });
        }
        outbox.push_finished(finished(done, 0));
        // Not written yet: kept.
        assert!(outbox.take_forgotten().is_empty());
        take_all(&outbox);
        std::thread::sleep(Duration::from_millis(5));
        assert_eq!(outbox.take_forgotten(), vec![(done, 1)]);
        assert!(outbox.take_forgotten().is_empty());
        assert!(outbox.knows_run(running));
        // Without a connection, no time counts; what was written is named as written.
        outbox.on_disconnect();
        outbox.push_finished(finished(running, 0));
        assert!(outbox.finished_written().is_empty());
        take_all(&outbox);
        std::thread::sleep(Duration::from_millis(5));
        assert!(outbox.take_forgotten().is_empty());
        assert_eq!(outbox.finished_written(), vec![(running, 1)]);
        // Another execution of the run takes its place: the finished one is named, by its
        // epoch; the same epoch again is not.
        outbox.open_run(RunAccepted {
            run_id: running,
            epoch: 2,
        });
        assert_eq!(outbox.take_forgotten(), vec![(running, 1)]);
        outbox.resume_run(running, 2, 0);
        assert!(outbox.take_forgotten().is_empty());
        // A dropped execution is named; one that is not there is not.
        outbox.drop_run(running, 2);
        outbox.drop_run(running, 2);
        assert_eq!(outbox.take_forgotten(), vec![(running, 2)]);
    }

    /// Only an orderly close names the ends written by then as delivered, and once.
    #[test]
    fn an_orderly_close_delivers_the_ends_written_before_it() {
        let outbox = Outbox::new();
        let (written, unwritten) = (Uuid::new_v4(), Uuid::new_v4());
        outbox.open_run(RunAccepted {
            run_id: written,
            epoch: 1,
        });
        outbox.push_finished(finished(written, 0));
        take_all(&outbox);
        outbox.open_run(RunAccepted {
            run_id: unwritten,
            epoch: 1,
        });
        outbox.push_finished(finished(unwritten, 0));
        // Written, on a connection that then broke: not known to be delivered.
        assert!(outbox.take_delivered_at_the_close().is_empty());
        outbox.closed_in_order();
        assert_eq!(outbox.take_delivered_at_the_close(), vec![(written, 1)]);
        assert!(outbox.take_delivered_at_the_close().is_empty());
    }

    #[test]
    fn what_is_not_taken_stays_unsent() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        for seq in 1..=3 {
            outbox.push_event(event(run, seq, false));
        }
        assert!(matches!(outbox.take_next(), Some(Message::RunAccepted(_))));
        assert!(matches!(outbox.take_next(), Some(Message::RunEvent(e)) if e.seq == 1));
        // The connection has written two messages; the others still wait here.
        assert!(!outbox.is_drained());
        assert!(!outbox.all_finished_sent());
        outbox.push_finished(finished(run, 3));
        let rest = take_all(&outbox);
        assert_eq!(event_ids(&rest), vec![(run, 2), (run, 3)]);
        assert!(matches!(rest.last(), Some(Message::RunFinished(_))));
        assert!(outbox.is_drained());
        assert!(outbox.all_finished_sent());
        assert!(outbox.take_next().is_none());
    }

    #[test]
    fn control_and_accepted_go_first_and_runs_take_turns() {
        let outbox = Outbox::new();
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        outbox.open_run(RunAccepted {
            run_id: a,
            epoch: 1,
        });
        for seq in 1..=3 {
            outbox.push_event(event(a, seq, false));
        }
        assert!(matches!(outbox.take_next(), Some(Message::RunAccepted(r)) if r.run_id == a));
        assert!(matches!(outbox.take_next(), Some(Message::RunEvent(e)) if e.seq == 1));
        // Run b is assigned while run a has a backlog: its run.accepted overtakes that
        // backlog, and control messages overtake everything.
        outbox.open_run(RunAccepted {
            run_id: b,
            epoch: 1,
        });
        for seq in 1..=3 {
            outbox.push_event(event(b, seq, false));
        }
        outbox.push_control(Message::Error(tinfirm_protocol::ErrorMessage {
            code: "X".into(),
            message: "x".into(),
            run_id: None,
            epoch: None,
            seq: None,
            retry_after_ms: None,
        }));
        assert!(matches!(outbox.take_next(), Some(Message::Error(_))));
        assert!(matches!(outbox.take_next(), Some(Message::RunAccepted(r)) if r.run_id == b));
        let rest = take_all(&outbox);
        let ids = event_ids(&rest);
        // The runs take turns; each run's events stay in order.
        assert_eq!(ids.len(), 5);
        assert_ne!(ids[0].0, ids[1].0, "{ids:?}");
        for run in [a, b] {
            let seqs: Vec<u64> = ids
                .iter()
                .filter(|(r, _)| *r == run)
                .map(|(_, s)| *s)
                .collect();
            let expected: Vec<u64> = if run == a { vec![2, 3] } else { vec![1, 2, 3] };
            assert_eq!(seqs, expected);
        }
        assert!(outbox.is_drained());
    }

    #[test]
    fn keeps_order_and_resends_window_after_reconnect() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        for seq in 1..=3 {
            outbox.push_event(event(run, seq, false));
        }
        let sent = take_all(&outbox);
        assert_eq!(sent.len(), 4);
        assert!(matches!(sent[0], Message::RunAccepted(_)));
        assert!(outbox.is_drained());

        outbox.push_event(event(run, 4, false));
        outbox.on_reconnect();
        let active = outbox.active_runs();
        assert_eq!(active.len(), 1);
        assert_eq!(active[0].last_seq, 4);
        let resent = take_all(&outbox);
        // Accepted is not repeated; events 1..=4 are.
        let seqs: Vec<u64> = resent
            .iter()
            .filter_map(|m| match m {
                Message::RunEvent(e) => Some(e.seq),
                _ => None,
            })
            .collect();
        assert_eq!(seqs, vec![1, 2, 3, 4]);
        assert!(!resent.iter().any(|m| matches!(m, Message::RunAccepted(_))));

        outbox.push_finished(finished(run, 4));
        let last = take_all(&outbox);
        assert!(matches!(last.last(), Some(Message::RunFinished(_))));
        assert!(outbox.all_finished_sent());
    }

    #[test]
    fn a_run_taken_back_is_listed_and_sends_no_second_accepted() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        outbox.resume_run(run, 3, 1000);
        let active = outbox.active_runs();
        assert_eq!(
            (active[0].run_id, active[0].epoch, active[0].last_seq),
            (run, 3, 1000)
        );
        outbox.push_event(RunEvent {
            epoch: 3,
            ..event(run, 1001, false)
        });
        outbox.push_finished(RunFinished {
            epoch: 3,
            ..finished(run, 1001)
        });
        let sent = take_all(&outbox);
        assert!(matches!(&sent[0], Message::RunEvent(e) if e.seq == 1001));
        assert!(matches!(sent.last(), Some(Message::RunFinished(_))));
        assert!(!sent.iter().any(|m| matches!(m, Message::RunAccepted(_))));
    }

    /// The run ids of `hello.activeRuns`.
    fn ids(active: Vec<ActiveRun>) -> Vec<Uuid> {
        active.into_iter().map(|a| a.run_id).collect()
    }

    /// A run whose end has been written, with one event before it; the time of the write.
    fn finished_and_written(outbox: &Outbox) -> (Uuid, Instant) {
        let run = Uuid::new_v4();
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        outbox.push_event(event(run, 1, false));
        outbox.push_finished(finished(run, 1));
        let _ = take_all(outbox);
        (run, Instant::now())
    }

    #[test]
    fn holds_runs_until_their_end_was_written_long_enough_on_a_connection() {
        let outbox = Outbox::new();
        assert!(!outbox.holds_runs());
        let (run, written) = finished_and_written(&outbox);
        assert!(
            outbox.holds_runs(),
            "a finish just written may be sent again"
        );
        let second = Duration::from_secs(1);
        assert!(outbox.holds_runs_at(written + DEFAULT_FINISHED_RETENTION - second));
        // The connection stayed up for the retention after the write: the end arrived.
        assert!(!outbox.holds_runs_at(written + DEFAULT_FINISHED_RETENTION + second));
        assert!(!outbox.knows_run(run));
    }

    /// The server went down just after the kernel acknowledged a `run.finished` its process
    /// never read, and came back 45 s later: the host still lists the run in `hello` and writes
    /// its end again, so the server ends it with the host's outcome instead of losing it.
    #[test]
    fn a_finish_lost_with_the_connection_is_listed_and_sent_again_after_a_reconnect() {
        let outbox = Outbox::new();
        let (run, written) = finished_and_written(&outbox);
        outbox.on_disconnect_at(written);

        let hello = outbox.active_runs_at(written + Duration::from_secs(45));
        assert_eq!(ids(hello), vec![run]);
        outbox.on_reconnect();
        let resent = take_all(&outbox);
        assert_eq!(event_ids(&resent), vec![(run, 1)]);
        assert!(matches!(resent.last(), Some(Message::RunFinished(f)) if f.run_id == run));
        // Its retention counts again from this write, on this connection.
        let rewritten = Instant::now();
        assert!(
            outbox.holds_runs_at(rewritten + DEFAULT_FINISHED_RETENTION - Duration::from_secs(1))
        );
        assert!(
            !outbox.holds_runs_at(rewritten + DEFAULT_FINISHED_RETENTION + Duration::from_secs(1))
        );
    }

    /// The host notices a dead connection only after its silence limit, and the server stays
    /// away for ten minutes: time without a connection does not count, so the run is still
    /// held while the host tries to reconnect, and listed and sent again when it succeeds.
    #[test]
    fn time_without_a_connection_does_not_count() {
        let outbox = Outbox::new();
        let (run, written) = finished_and_written(&outbox);
        outbox.on_disconnect_at(written + Duration::from_secs(45));
        // A failed attempt to connect ends no connection: the first end counts.
        outbox.on_disconnect_at(written + Duration::from_secs(300));

        assert!(outbox.holds_runs_at(written + Duration::from_secs(300)));
        assert_eq!(
            ids(outbox.active_runs_at(written + Duration::from_secs(600))),
            vec![run]
        );
        outbox.on_reconnect();
        assert!(
            matches!(take_all(&outbox).last(), Some(Message::RunFinished(f)) if f.run_id == run)
        );
    }

    /// A finish the connection carried for longer than the retention reached the server: after
    /// a later reconnect the run is neither listed nor sent again.
    #[test]
    fn a_finish_older_than_the_retention_is_not_sent_again() {
        let outbox = Outbox::with_retention(Duration::from_secs(60));
        let (run, written) = finished_and_written(&outbox);
        outbox.on_disconnect_at(written + Duration::from_secs(61));

        assert!(
            outbox
                .active_runs_at(written + Duration::from_secs(90))
                .is_empty()
        );
        outbox.on_reconnect();
        assert!(take_all(&outbox).is_empty());
        assert!(!outbox.knows_run(run));
    }

    #[test]
    fn caps_buffer_dropping_logs_first() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        let _ = take_all(&outbox);
        let mut seq = 0;
        for i in 0..(MAX_BUFFERED_EVENTS_PER_RUN + 100) {
            seq += 1;
            outbox.push_event(event(run, seq, i % 2 == 0));
        }
        assert_eq!(outbox.buffered(run), MAX_BUFFERED_EVENTS_PER_RUN);
        assert_eq!(outbox.dropped(run), 100);
        let sent = take_all(&outbox);
        let logs = sent
            .iter()
            .filter(|m| matches!(m, Message::RunEvent(e) if e.event.is_log()))
            .count();
        // 100 LOG events were dropped; every message event survived.
        assert_eq!(logs, (MAX_BUFFERED_EVENTS_PER_RUN + 100) / 2 - 100);
    }

    #[test]
    fn a_refused_event_goes_again_before_the_runs_later_items_in_order() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        for seq in 1..=6 {
            outbox.push_event(event(run, seq, false));
        }
        let _ = take_all(&outbox);
        for seq in 7..=8 {
            outbox.push_event(event(run, seq, false));
        }
        // The server refused 3 and then 5, written before 7 and 8.
        assert!(outbox.retry_event(run, 1, 3, Duration::ZERO));
        assert!(outbox.retry_event(run, 1, 5, Duration::ZERO));
        assert_eq!(
            event_ids(&take_all(&outbox)),
            vec![(run, 3), (run, 5), (run, 7), (run, 8)]
        );
        // Another execution's refusal, or an event no longer held, changes nothing.
        assert!(!outbox.retry_event(run, 2, 4, Duration::ZERO));
        assert!(!outbox.retry_event(run, 1, 99, Duration::ZERO));
        assert!(take_all(&outbox).is_empty());
    }

    #[test]
    fn a_refused_event_holds_its_run_but_not_the_others() {
        let outbox = Outbox::new();
        let held = Uuid::new_v4();
        let other = Uuid::new_v4();
        for run in [held, other] {
            outbox.open_run(RunAccepted {
                run_id: run,
                epoch: 1,
            });
            outbox.push_event(event(run, 1, false));
        }
        let _ = take_all(&outbox);
        assert!(outbox.retry_event(held, 1, 1, Duration::from_secs(30)));
        outbox.push_event(event(held, 2, false));
        outbox.push_event(event(other, 2, false));
        assert_eq!(event_ids(&take_all(&outbox)), vec![(other, 2)]);
        // At the end of the hold the refused one goes first, then the rest.
        let now = Instant::now() + Duration::from_secs(31);
        let mut inner = outbox.lock();
        let q = inner.runs.iter_mut().find(|q| q.run_id == held).unwrap();
        let mut sent = Vec::new();
        while let Some(Message::RunEvent(e)) = q.take_next(now) {
            sent.push(e.seq);
        }
        assert_eq!(sent, vec![1, 2]);
        // A refusal's hold is at most a minute.
        drop(inner);
        assert!(outbox.retry_event(held, 1, 2, Duration::from_secs(3600)));
        let inner = outbox.lock();
        let q = inner.runs.iter().find(|q| q.run_id == held).unwrap();
        assert!(q.held_until.unwrap() <= Instant::now() + MAX_RETRY_HOLD);
    }

    #[test]
    fn a_reconnect_ends_the_hold() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        outbox.push_event(event(run, 1, false));
        let _ = take_all(&outbox);
        assert!(outbox.retry_event(run, 1, 1, Duration::from_secs(30)));
        assert!(take_all(&outbox).is_empty());
        outbox.on_reconnect();
        // The replay passes the server's rates: the run's window goes out at once.
        assert_eq!(event_ids(&take_all(&outbox)), vec![(run, 1)]);
    }

    #[test]
    fn sent_items_are_dropped_before_unsent_ones() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        for seq in 1..=10 {
            outbox.push_event(event(run, seq, false));
        }
        let _ = take_all(&outbox);
        for seq in 11..=(MAX_BUFFERED_EVENTS_PER_RUN as u64 + 5) {
            outbox.push_event(event(run, seq, false));
        }
        assert_eq!(outbox.dropped(run), 0);
        let unsent = take_all(&outbox);
        assert_eq!(unsent.len(), MAX_BUFFERED_EVENTS_PER_RUN - 5);
    }

    #[test]
    fn a_revocations_confirmation_goes_in_its_runs_order_and_again_after_a_reconnect() {
        let outbox = Outbox::new();
        let run = Uuid::new_v4();
        let revoked = |run_id: Uuid, epoch: i64| RunGitRevoked {
            run_id,
            epoch,
            component_ids: vec![Uuid::nil()],
        };
        // No queue of that execution yet: the caller keeps it.
        assert!(!outbox.push_revoked(revoked(run, 1)));
        outbox.open_run(RunAccepted {
            run_id: run,
            epoch: 1,
        });
        assert!(!outbox.push_revoked(revoked(run, 2)), "another epoch");
        outbox.push_event(event(run, 1, true));
        assert!(outbox.push_revoked(revoked(run, 1)));
        outbox.push_event(event(run, 2, false));
        let sent = take_all(&outbox);
        assert!(matches!(sent[0], Message::RunAccepted(_)));
        assert!(matches!(&sent[1], Message::RunEvent(e) if e.seq == 1));
        assert!(matches!(&sent[2], Message::RunGitRevoked(r) if r.run_id == run));
        assert!(matches!(&sent[3], Message::RunEvent(e) if e.seq == 2));
        // Lost with the connection: written again after the next welcome, in order.
        outbox.on_disconnect();
        outbox.on_reconnect();
        let again = take_all(&outbox);
        assert_eq!(again.len(), 3, "{again:?}");
        assert!(matches!(&again[1], Message::RunGitRevoked(_)));
        // Once the run's end is queued, nothing more is confirmed.
        outbox.push_finished(finished(run, 2));
        assert!(outbox.push_revoked(revoked(run, 1)));
        let last = take_all(&outbox);
        assert!(
            matches!(last.as_slice(), [Message::RunFinished(_)]),
            "{last:?}"
        );
    }
}
