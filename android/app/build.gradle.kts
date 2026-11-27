plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.nattviken.hzqr"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.nattviken.hzqr"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"

        externalNativeBuild {
            cmake {
                // The format core is C++: Android ships neither brotli nor
                // zstd, and reimplementing the schema engine in Kotlin would
                // be a second source of format drift. arm64 for phones,
                // x86_64 so the emulator works too.
                arguments += listOf("-DANDROID_STL=c++_shared")
                cppFlags += "-O2"
            }
        }
        ndk {
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // The APK is sideloaded, not published to a store.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }

    // The catalogue ships as a plain tar and Gradle deflates it into the APK.
    // Shipping it pre-gzipped does not work: the build unpacks the gz layer
    // and then stores the result uncompressed, which is the worst of both.
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("androidx.constraintlayout:constraintlayout:2.2.1")

    // CameraX for the preview and frame analysis.
    val camerax = "1.4.1"
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-view:$camerax")

    // ZXing core alone reads QR out of a YUV plane. ML Kit would drag in Play
    // Services for something this small.
    implementation("com.google.zxing:core:3.5.3")
}
