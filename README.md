# Privacy Containers

Use two accounts on the same site side by side in Firefox. Route one
container through a proxy while the other connects directly, or clear a
site's data in one container without signing out of the other.

**[Install Privacy Containers for Firefox](https://addons.mozilla.org/addon/privacy-containers/)**

![Container settings with per-container proxies, headers, and shortcuts](.github/images/configuration-overview.png)

## Set up each container for the task

- **Choose its connection.** Connect directly or assign a reusable HTTP,
  HTTPS, or SOCKS proxy. Configure remote DNS, HTTP/HTTPS proxy authentication,
  and bypass rules when needed.
- **Customize its requests.** Add headers globally or per container, including
  the PwnFox-compatible `X-PwnFox-Color` header.
- **Keep sites in the intended containers.** Use Host Rules to allow or block
  sites by container. For example, restrict a client's target hosts to its
  test containers. If a link is blocked, reopen it in an allowed container.
- **Reach the right session from the keyboard.** Give containers shortcuts
  to open new tabs or reopen the current tab in them. Configure shortcuts
  to switch, move, and pin tabs too.
- **Reuse your setup.** Export and import settings as JSON.

![Host Rules restricting target sites to selected containers](.github/images/host-rules-configuration.png)

## Check the current page and manage site data

The toolbar popup shows the current container, route, matching Host Rule,
cookie count, and custom headers. Follow a link to its settings, restore
paste or text selection, or re-enable disabled fields.

![Toolbar popup with the Manage site data link](.github/images/toolbar-popup.png)

Choose **Manage site data** to start with the current site and container.
Open **Site Data** in settings to start with all containers, including
Default. Paste several domains, pick data types, then select individual
rows or all matching entries across pages.

![Site Data showing value previews in two containers and the full value of a local storage key](.github/images/site-data.png)

Create or edit cookies and storage keys one at a time. Open pages expose
local storage and per-tab session storage. Secure pages also let you delete
named caches from Cache Storage.

For closed sites, enter the domains and choose **Clear sites…**. Grant the
optional permission to clear local and session storage together or remove
all IndexedDB databases for the listed hosts and containers. Before
[Firefox 146](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/146),
keep tabs open to clear their session storage.

## Get started

1. [Install the extension](https://addons.mozilla.org/addon/privacy-containers/).
2. Open the toolbar popup and select **Containers & proxies config**.
3. Create or reuse a Firefox Container. Assign a proxy if needed, or leave
   it on a direct connection.
4. Open a tab in that container. Its route applies immediately.

Add headers, Host Rules, and container shortcuts from the same page as needed.

## Privacy

No account, telemetry, cloud service, or remotely loaded code. Settings stay
in Firefox unless you export them. Exports never include site data.

## Requirements and license

Requires desktop Firefox 142 or later with Firefox Containers enabled.

Released under the [Mozilla Public License 2.0](LICENSE).
