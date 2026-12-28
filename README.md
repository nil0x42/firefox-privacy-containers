# Privacy Containers

**Give each Firefox Container its own proxy, headers, site rules, and shortcuts.**

Firefox Containers keep cookies and logins separate, so you can use several
accounts on the same website side by side. Send work tabs through your
company proxy while personal tabs connect directly.

Compare the admin and customer views of your store in one window. Clear
the customer's cookies and storage without signing out of the admin account.

**[Install Privacy Containers for Firefox](https://addons.mozilla.org/addon/privacy-containers/)**

![Container settings with per-container proxies, headers, and shortcuts](.github/images/configuration-overview.png)

## Set up each container for the task

- **Choose its connection.** Connect directly or assign a reusable HTTP,
  HTTPS, or SOCKS proxy. Configure remote DNS, HTTP/HTTPS proxy authentication,
  and bypass rules when needed.
- **Customize requests.** Set headers globally or per container, including
  `X-PwnFox-Color` for PwnFox.
- **Keep sites in the right containers.** Use Host Rules to limit your
  intranet to the Work container. Reopen blocked links in an allowed container.
- **Reach the right session from the keyboard.** Open or reopen a tab in
  a chosen container. Set shortcuts to switch, move, or pin tabs too.
- **Reuse your setup.** Export and import settings as JSON.

![Host Rules restricting target sites to selected containers](.github/images/host-rules-configuration.png)

## Check the current page and act on it

See the current tab's container, main-page route, matching Host Rule, cookie
count, and effective custom headers in the toolbar popup. Follow linked
names to open the relevant settings.

- Choose **Manage site data** to start with the current site and container.
- Restore blocked paste or text selection.
- Re-enable disabled form fields.

![Toolbar popup with the Manage site data link](.github/images/toolbar-popup.png)

In **Site Data**, edit a cookie or storage value. To clear several sites
at once, choose the containers, paste the domains, and select what to remove.

![Site Data showing value previews in two containers and the full value of a local storage key](.github/images/site-data.png)

## Get started

1. [Install the extension](https://addons.mozilla.org/addon/privacy-containers/).
2. Open the toolbar popup and select **Containers & proxies config**.
3. Create or reuse a Firefox Container. Assign a proxy if needed, or leave
   it on a direct connection.
4. Open a tab in that container. Its route applies immediately.

## Privacy

No account, telemetry, cloud service, or remotely loaded code. Settings stay
in Firefox unless you export them. Exports exclude cookies and site storage.
Keep them private if they contain proxy passwords or custom headers.

## Requirements and license

Requires desktop Firefox 142 or later with Firefox Containers enabled.

Released under the [Mozilla Public License 2.0](LICENSE).
