# SpeakStill for Android

The app shows the same files as the website, copied during the build, and `native.js` connects them to the phone. There is no second version of the interface to maintain.

| File | What it has |
|---|---|
| `MainActivity.java` | the screen, files and sharing |
| `Speech.java` | the phone's voice, spoken or saved to a file |
| `AlarmService.java` | the call button |
| `test.py` | the test that runs on an emulator |
| `sign.sh` | the signature of the final version |

Every push to `main` builds the app on GitHub, tests it on an emulator and updates the [test version](https://github.com/speakstill/speakstill/releases/tag/android-test).

## Build on your computer

With JDK 17, Gradle 9.6 and the Android SDK: `gradle -p android assembleDebug`

## Test version and final version

The test version is signed with a temporary key that changes in every build. Android therefore refuses to install one over another: save a backup, uninstall the old one and install the new one.

The final version has one permanent key, kept by the owner of the project and **never** committed. It is in the environment `android-release` of GitHub, as `KEYSTORE_BASE64` and `KEYSTORE_PASSWORD`. After the tests, `sign.sh` signs the app with it and refuses any other key. Without the key, only the test version is published. Whoever loses that key can no longer update the app on people's phones.

## Known limits

- "Do not disturb" can mute the call button if it does not allow alarms.
- Some brands close apps in the background to save battery. If the call stops by itself, remove the battery restriction of the app.
