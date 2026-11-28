# hzQR for Android

Scan a code, see what it carried. Everything happens on the device.

## What ships inside the APK

| | |
|---|---|
| Catalogue | **1000 profiles**, 2.7 MB compressed in assets, unpacked on first launch — but see below: these are the *older* library, not the 81 measured profiles the server now uses |
| Format core | the same C++ as the command line tool, through JNI |
| Codecs | brotli and zstd, built from source for arm64-v8a and x86_64 |
| APK | about 20 MB |

## The catalogue in this APK is the wrong one

The asset holds the 1,000-profile synthetic library. `catalog/profiles/` in
the hzqr repository holds 81 profiles chosen by measurement, and the two id
sets were compared directly: **1000 against 81, zero in common.** A profile
code produced by hzqr.nattviken.com today therefore names an id this APK has
never heard of, and the published bundle it would fall back to does not have
it either.

Packed, standard and link codes are unaffected — they name no profile. So is
every code printed against the old library, which is why the fix is to add
the measured profiles alongside rather than replace the asset: replacing it
would make those codes undecodable, permanently.

Rebuilding the asset from `catalog/profiles` is the outstanding work.

## Network, and when it is used

Catalogue and packed codes decode with **no network call at all** — the
profiles and the format core are inside the APK. Verified on a phone in
airplane mode: a train ticket payload decoded to `ticket-train-en (NS3ZNP),
dictionary v1` with the full JSON. `NS3ZNP` is an old-library id; a code made
against one of the 81 measured profiles does not decode here at all yet.

The **Link** type is the exception, and the reason the app declares the
INTERNET permission. Such a code carries an address rather than data, so the
only way to read one is to fetch it — which means the server holding it has
your content and sees every scan. The app says which of the two happened on
every result, in those words, because the difference is the whole privacy
story of the format:

    ticket-train-en (NS3ZNP), dictionary v1 — decoded here, nothing sent
    Link — fetched from hzqr.nattviken.com. That server holds this data and saw the request.

## Building

    cd android
    echo "sdk.dir=$HOME/Android/Sdk" > local.properties
    ./gradlew assembleDebug
    adb install -r app/build/outputs/apk/debug/app-debug.apk

The first build fetches brotli and zstd through CMake FetchContent, so it
needs network and takes a few minutes; later builds use the cache.

`app/src/main/assets/catalog.dat` is the catalogue bundle and is gitignored —
copy it from the published catalogue before building:

    curl -Lo app/src/main/assets/catalog.dat \
      https://raw.githubusercontent.com/hugowikstrom/hzqr-catalog/main/catalog.tar.gz

## Driving it from a script

The camera is awkward to automate and a 267-character payload is hopeless to
type, so the app also accepts one as an intent extra. Any app that has
scanned a code can share text here too.

    adb shell am start -n com.nattviken.hzqr/.MainActivity --es payload "'HZ1:RB…'"

## Traps worth remembering

- **An asset named `.tar.gz` gets unpacked by the build** and the result
  stored uncompressed, which doubled the APK. Naming it `.dat` leaves it
  exactly as given.
- **tar pads its header fields with NUL, not space.** Trimming on space
  leaves the NULs in the path and the whole archive unpacks into nothing.
- **targetSdk 36 draws edge to edge**; without a window-insets listener the
  title sits under the status bar clock.
- **Material3's default primary is purple** and its `colorOnPrimary` makes
  text unreadable on our blue. Both are set explicitly.
- `/data/data/<pkg>` is not readable over adb on a real phone — use
  `adb shell run-as com.nattviken.hzqr`.
