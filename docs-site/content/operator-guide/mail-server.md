# Connect a mail server

Agents can notify people by email once your Tinfirm knows a mail server. This page is for operators: the settings, for Helm and Docker Compose, and what the sender's domain needs. Tinfirm sends nothing else by email. The other channels, push, Slack, Teams and Telegram, need nothing from you but the way out to the internet.

After this, an Owner or Admin of each company switches email on: [Let agents notify people](../admin-guide/notifications.md#email).

## Before you start

You need from your mail server or provider:

- its host name and port: usually 587 with STARTTLS, or 465 with TLS;
- a user name and a password, or an app password or API key where the provider wants one;
- an address to send from, such as `agents@example.com`, that this account may use.

Any SMTP server works: your own, Microsoft 365, Google Workspace's relay, or a sending service. Tinfirm checks the server's certificate. For a certificate of your own authority, give the server a Java trust store that holds the authority, with `-Djavax.net.ssl.trustStore=…` in [`JAVA_TOOL_OPTIONS`](../reference/configuration.md#logging-metrics-and-the-jvm).

## Kubernetes with Helm

1. Create a Secret with the sign-in, in Tinfirm's namespace:

    ```sh
    read -rs MAIL_PASSWORD
    kubectl create secret generic tinfirm-mail --namespace tinfirm \
      --from-literal=username=agents@example.com \
      --from-literal=password="$MAIL_PASSWORD"
    ```

2. Add the server to your values:

    ```yaml
    mail:
      host: smtp.example.com
      security: STARTTLS          # or TLS; the port follows: 587 or 465
      from: "Tinfirm <agents@example.com>"
      existingSecret: tinfirm-mail
    ```

3. Upgrade the release. The server restarts with the settings, and refuses to start with ones that cannot work, such as a host without a sender; its log says which.

The chart's network policy lets the server reach any address on the mail server's port. Narrow it with `networkPolicy.egress.mail.to`:

```yaml
networkPolicy:
  egress:
    mail:
      to:
        - ipBlock:
            cidr: 203.0.113.25/32
```

## Docker Compose

Set these in `deploy/compose/.env` and start the server again:

```sh
TINFIRM_MAIL_HOST=smtp.example.com
TINFIRM_MAIL_FROM=Tinfirm <agents@example.com>
TINFIRM_MAIL_USERNAME=agents@example.com
TINFIRM_MAIL_PASSWORD=…
```

`TINFIRM_MAIL_SECURITY=TLS` is for port 465. [Configuration](../reference/configuration.md#email) lists every variable.

## A relay inside your network

For a relay that takes mail from your network without a password and without TLS, set `security: NONE` (`TINFIRM_MAIL_SECURITY=NONE`), port 25 unless you set another. The mail then crosses your network in clear text. Tinfirm refuses to start with `NONE` and a password, which would cross it too.

## Your domain

For mail that is not taken for spam, the domain of the sender's address needs:

- **SPF**: a DNS record that names your mail server among those that may send for the domain;
- **DKIM**: your mail server signs the mail, with its public key in the domain's DNS;
- **DMARC**, if you have it, aligned with both.

Your mail provider gives the records. Use an address of its own for Tinfirm, so that you can tell its mail apart and revoke its password alone.

## Check it

1. As an Owner or Admin, open **Settings**, **Notifications**, and switch **Email** on.
2. Open **Notifications** in the account menu at the foot of the sidebar, and choose **Send a test** beside **Email**.

When it fails, the page says why. The usual reasons:

| Message | Reason |
|---|---|
| *The mail server could not be reached (…)* | The host or port is wrong, or a firewall or network policy is in the way. `SSLHandshakeException` is a certificate the server's Java does not trust |
| *The mail server refused Tinfirm's sign-in* | The user name or password is wrong, or the provider wants an app password |
| *The mail server refused the email (550)* | The account may not send from the address, or the server knows no such recipient |

Mail that waits for a server that does not answer is tried again for 24 hours.
