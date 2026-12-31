-- feed_poll_due (V101) sees when each feed is read next (CONVENTIONS §7, §15.36). The schema owner runs this file.
--
-- The function runs as the schema owner, which row-level security forced on a table hides every row of but those of the
-- company in context, and a worker's tick has none. V101 gave the owner no policy on feed_poll, as the other due
-- functions have on the tables they look through, so it took every feed for one never read: each tick got the same
-- feeds, the oldest first, and those after the first 50 were never read; and no feed was read once more to forget its
-- seeding when its last trigger went.

CREATE POLICY feed_poll_owner_lookup ON feed_poll FOR SELECT TO CURRENT_USER USING (true);
