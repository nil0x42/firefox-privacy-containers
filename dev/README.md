# Testing in Firefox

Run `npm ci`, then `npm run package`. For temporary testing in
`about:debugging`, load the root `manifest.json` or
`dist/privacy-containers-dev.xpi`. Both appear as **Privacy Containers (Dev)**
and have their own settings. Use a separate Firefox profile to keep test
tabs, containers and network settings isolated.

Reserve `dist/amo/` for Mozilla submissions. Loading a release build as a
temporary extension and clicking **Remove** can erase the installed
extension’s settings and site permissions, even when it’s disabled.
