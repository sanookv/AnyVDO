$ErrorActionPreference = 'Stop'
if (-not (Get-Command flutter -ErrorAction SilentlyContinue)) { throw 'Install Flutter and Android SDK first: https://docs.flutter.dev/get-started/install/windows/mobile' }
$mobileRoot = $PSScriptRoot
$targetProject = Join-Path $mobileRoot 'app'
if (Test-Path -LiteralPath $targetProject) { throw 'mobile/app already exists. Preserve your edits; bootstrap only runs on a fresh target.' }
& flutter create --platforms=android --org=com.anyvdo --project-name=anyvdo $targetProject
if ($LASTEXITCODE -ne 0) { throw 'flutter create failed' }
Copy-Item -Path (Join-Path $mobileRoot 'template\*') -Destination $targetProject -Recurse -Force
$gradlePath = Join-Path $targetProject 'android\app\build.gradle.kts'
if (-not (Test-Path -LiteralPath $gradlePath)) { throw 'Expected Flutter Kotlin Gradle template. Adapt build settings manually for your Flutter version.' }
@'

android {
    defaultConfig { minSdk = 29 }
    packaging { jniLibs { useLegacyPackaging = true } }
}
dependencies {
    implementation("io.github.junkfood02.youtubedl-android:library:0.18.1")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1")
}
'@ | Add-Content -LiteralPath $gradlePath -Encoding utf8
# The Flutter sample widget test targets the generated counter app, not AnyVDO.
$sampleTest = Join-Path $targetProject 'test\widget_test.dart'
if (Test-Path -LiteralPath $sampleTest) { Remove-Item -LiteralPath $sampleTest }
Push-Location $targetProject
try { & flutter pub get; if ($LASTEXITCODE -ne 0) { throw 'flutter pub get failed' } }
finally { Pop-Location }
Write-Host 'Source generated. Next: cd mobile/app; flutter analyze; flutter build apk --debug'
