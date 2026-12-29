# Testing in Firefox

Run `npm ci`, then `npm run package`. For temporary testing in
`about:debugging`, load the root `manifest.json` or
`dist/privacy-containers-dev.xpi`. Both appear as **Privacy Containers (Dev)**
and have their own settings. Use a separate Firefox profile to keep test
tabs, containers and network settings isolated.

Reserve `dist/amo/` for Mozilla submissions. Loading a release build as a
temporary extension and clicking **Remove** can erase the installed
extension’s settings and site permissions, even when it’s disabled.

After building, `npm run test:upgrade -- v0.2.0` saves sample settings with
the tagged code and reloads the package in the same disposable profile.
CI checks upgrades from 0.2.0 and the latest preceding release.
