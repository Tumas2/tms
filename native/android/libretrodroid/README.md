# LibretroDroid, patched for TMS

The phone app plays games with [LibretroDroid](https://github.com/Swordfish90/LibretroDroid)
(GameHost.kt). This folder holds TMS's build of it: version **0.14.0** (tag `0.14.0`, the one
the app used from JitPack before) with one patch.

- `libretrodroid-0.14.0-tms.aar`: the build the app uses (`build.gradle.kts`, `files(...)`).
- `libretrodroid-0.14.0-tms.diff`: the patch, against the `0.14.0` tag.

## The patch: the joypad bitmask

LRPS2 (the PS2 core) reads the buttons only through `RETRO_DEVICE_ID_JOYPAD_MASK` (all buttons
at once), without asking first whether the frontend supports it. LibretroDroid 0.14.0 (and its
master at the time) doesn't, so no PS2 button reached the game. The patch:

- `input.cpp`: answers `RETRO_DEVICE_ID_JOYPAD_MASK` with a mask built from the single buttons
  (the D-pad's diagonals and the stick-as-D-pad included, as for single reads);
- `environment.cpp`: answers `RETRO_ENVIRONMENT_GET_INPUT_BITMASKS` with true.

Cores that read one button at a time are unchanged; cores that ask for the mask now get it.

## The patch: loading a state into protected RAM

LRPS2 on arm64 makes the pages of its main RAM that it compiled code from read-only, to notice
code being overwritten. Its fault handler only covers its own CPU threads, and its arm64
recompiler's reset doesn't lift the protection (the x86 one does: `mmap_ResetBlockTracking`).
So writing a state into that RAM from LibretroDroid's thread crashed the app on every load
(seen on a Galaxy Z Fold6: SIGSEGV in a memcpy in `retro_unserialize`).

- `libretrodroid.cpp`, `unserializeState`: before the load, the read-only pages of the core's
  `RETRO_MEMORY_SYSTEM_RAM` (from `/proc/self/maps`) are made writable; after it, read-only again,
  which is what the core's own records still say. Loads then work on the phone. Cores without
  read-only RAM are unchanged.

Better fixed in LRPS2 itself (its arm64 reset should lift the protection, as on x86).

## Rebuilding the AAR (Windows)

Needs Android Studio's JDK (17), and in the Android SDK: NDK 26.1.10909125 (upstream's; NDK 27
doesn't compile 0.14.0), CMake 3.22.1 and platform 33 (`sdkmanager "ndk;26.1.10909125"
"cmake;3.22.1" "platforms;android-33"`).

```sh
git clone --depth 1 --branch 0.14.0 --recurse-submodules --shallow-submodules https://github.com/Swordfish90/LibretroDroid.git
cd LibretroDroid
git apply --ignore-whitespace <tms>/native/android/libretrodroid/libretrodroid-0.14.0-tms.diff
echo "sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk" > local.properties
JAVA_HOME="/c/Program Files/Android/Android Studio/jbr" ./gradlew.bat :libretrodroid:assembleRelease
cp libretrodroid/build/outputs/aar/libretrodroid-release.aar <tms>/native/android/libretrodroid/libretrodroid-0.14.0-tms.aar
```

The AAR has no dependencies of its own beyond the app's (Kotlin's standard library,
`androidx.lifecycle:lifecycle-runtime-ktx`).

LibretroDroid is GPLv3, by Filippo Scognamiglio; this build's source is its 0.14.0 tag plus the
diff here.
