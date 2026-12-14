# VELIO for iOS (Capacitor)

> Workflow file: `ci/ios-testflight.yml`. Move it to `.github/workflows/ios-testflight.yml` to enable it (the bot token could not push workflow files).

This branch wraps the static velio.nu export (the files at the repo root, published from `main`)
in a native iOS app. TestFlight only: nothing here submits to App Store review.

- Display name: **VELIO**
- Bundle ID: **nu.velio.app**
- Version: 1.0.0, build number = UTC timestamp (yyMMddHHmm) per upload
- iPhone only, portrait

## How it works
- `npm run sync` copies the site into `www/` (scripts/prepare-www.mjs), turns on app mode in every page
  (`data-velio="app"`, `localStorage velio-entered=1`, plus `data-velio-native="ios"`), then runs `cap sync ios`.
- The web view runs at `capacitor://velio.nu`, so the site's own `velio.nu` checks behave as on the live site.
- `ios/App/App/CapacitorView.swift` maps `/about` to `/about/index.html` like GitHub Pages does.
- Links to other domains open in Safari. No App Transport Security exceptions, no allowNavigation, web inspector off.
- Icons and launch screen come from `assets/` (`npm run assets`, using @capacitor/assets).

## Before the first TestFlight build
1. App Store Connect API key (Users and Access > Integrations > App Store Connect API). Role **Admin**
   so Xcode can create the distribution certificate and profile automatically (App Manager is the minimum and may fail at signing).
2. Repository secrets (Settings > Secrets and variables > Actions):
   - `ASC_KEY_ID` key ID
   - `ASC_ISSUER_ID` issuer ID
   - `ASC_KEY_P8` contents of AuthKey_XXXX.p8 (the PEM text, or base64 of the file)
   - `APPLE_TEAM_ID` 10-character team ID (developer.apple.com > Membership)
   - `ASC_TESTER_EMAIL` Apple ID email of the internal tester (or pass tester_email when running manually)
3. App record: App Store Connect > Apps > + > New App, iOS, name VELIO, bundle ID nu.velio.app.
   The workflow registers the bundle ID itself if it is missing, but Apple requires the app record to be created first.
4. The tester must be a user on the App Store Connect team (internal testers only).

## Run it
- Push to `ios-testflight`: unsigned simulator build only (compile check).
- Push a tag `testflight-<n>` (e.g. `git tag testflight-1 && git push origin testflight-1`) or run the workflow manually:
  archive, upload, wait for Apple processing, create the internal group "VELIO Internal", add the tester.
  The tester then installs VELIO from the TestFlight app.

## Needed on the API (velio-api.vercel.app)
The app's origin is `capacitor://velio.nu`. Add it to the allowed origins in `stripe-api/lib/cors.js`
on the API source branch and redeploy, otherwise payment and account calls from the app are blocked by CORS:

```js
const ALLOWED = new Set([
  "https://velvetfasion-a11y.github.io",
  "https://velio.nu",
  "https://www.velio.nu",
  "capacitor://velio.nu",
]);
```

## Google sign-in in the app
Google blocks OAuth in embedded web views, so in the app "Fortsätt med Google" uses a native plugin instead of Firebase's popup:
- `ios/App/App/VelioGoogleAuth.swift` runs the Google authorization-code flow with PKCE in ASWebAuthenticationSession,
  using the Google iOS OAuth client of the Firebase iOS app `nu.velio.app` (project velio-se, no client secret), and returns the Google ID token.
- `scripts/patch-google-auth.mjs` (run by `npm run sync`, only on the copy in www/) makes the site's Google function call that plugin
  inside the app, then `signInWithCredential` on the Firebase web SDK. The website is unchanged and still uses the popup.
  If the site bundle changes shape the patch fails the build instead of shipping a broken button.

## Layout in the app
`scripts/prepare-www.mjs` injects CSS (only when `data-velio-native` is set) that drops the 420px phone-frame cap, pads for the status bar and lifts the bottom bar above the home indicator.
`VelioBridgeViewController` passes the device safe-area insets to the web view (SwiftUI's ignoresSafeArea had zeroed env(safe-area-inset-*)).

## Push notifications
Real notifications that show when the app is in the background or closed (APNs, no Firebase Messaging SDK):
- Bundle ID `nu.velio.app` has the Push Notifications capability; `ios/App/App/App.entitlements` sets `aps-environment=production`
  (automatic signing regenerates the App Store profile with it).
- `ios/App/App/VelioPush.swift`: `VelioPush.register()` asks for permission and returns the APNs device token; taps hand the
  notification's `velio` payload (peer, chatId, jobId) to the site, which opens that chat. `capacitor.config.json` sets
  `ios.handleApplicationNotifications=false` so the app's own delegate (installed at launch) receives cold-start taps.
- The site (`src/lib/velio/push.ts` on the source branch) registers the token with velio-api after sign-in, unregisters on sign-out,
  and tells velio-api after it writes a chat message, offer or job change. velio-api (`stripe-api/lib/push.js`) checks the write
  in Firestore and sends to the other person's devices. Payment, "klart" and cancellations are pushed by velio-api itself.
- velio-api needs `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_KEY_P8` (an APNs auth key from developer.apple.com > Keys). Without them nothing is sent.
