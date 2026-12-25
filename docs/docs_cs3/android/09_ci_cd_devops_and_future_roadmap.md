# 09. CI/CD, DevOps & Future Architectural Roadmap

> **Status 2026-12-17 (Upstream Android reference (not this repo)).** A repository-wide check found 6 file name(s) here that no longer exist in the code, e.g. `.github/workflows/prerelease.yml`, `.github/workflows/build_to_archive.yml`, `.github/workflows/update_locales.yml`. The text below is kept as written at its date. See [docs/doc-status-register.md](../../doc-status-register.md).

## 1. Overview

To achieve 100% complete coverage of the CloudStream repository, this document covers the build pipelines, CI/CD automation, internationalization (i18n), repository policies, and the official future architectural migration roadmap to Jetpack Compose and Kotlin Multiplatform (KMP).

---

## 2. CI/CD Automation & GitHub Workflows (`.github/workflows/`)

CloudStream uses GitHub Actions to automate build, testing, localization, documentation, and pre-release distribution:

| Workflow File | Trigger / Schedule | Purpose & Actions Performed |
|---|---|---|
| [`.github/workflows/prerelease.yml`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/.github/workflows/prerelease.yml) | Push to `master` / Nightly | Compiles `prerelease` APK flavor, signs it using keystore secrets, extracts short git commit hash, and creates an automated GitHub Pre-release. |
| [`.github/workflows/build_to_archive.yml`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/.github/workflows/build_to_archive.yml) | Tag creation / Release | Builds production release APK and App Bundle (`.aab`), stripped of dependency metadata. |
| [`.github/workflows/update_locales.yml`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/.github/workflows/update_locales.yml) | Scheduled / Webhook | Runs `.github/locales.py` to pull updated translation strings from Hosted Weblate and commit updated `strings.xml` resources. |
| [`.github/workflows/generate_dokka.yml`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/.github/workflows/generate_dokka.yml) | Release / Dispatch | Runs Dokka documentation engine on `:app` and `:library` modules to output HTML API reference docs. |
| [`.github/workflows/instrumented-tests.yml`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/.github/workflows/instrumented-tests.yml) | Pull Request | Runs automated Android UI and unit test suites on Android emulators. |
| [`.github/workflows/pull_request.yml`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/.github/workflows/pull_request.yml) | PR submission | Validates Kotlin code style, linting rules, and compilation checks. |

---

## 3. Translation & Internationalization (i18n)

* **Platform**: Hosted Weblate (`hosted.weblate.org/engage/cloudstream`).
* **Automation**: The `.github/locales.py` script parses Weblate translation files and synchronizes Android XML string resources (`app/src/main/res/values-*/strings.xml`) across 40+ supported languages.

---

## 4. Repository Policies & Guidelines

* **AI Usage Policy ([`AI-POLICY.md`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/AI-POLICY.md))**:
  1. Contributors must explicitly disclose any AI tools used in Pull Requests or issues.
  2. All AI-generated code must be thoroughly tested before submitting PRs.
  3. Strict code reviews reject low-effort automated submissions.
* **Fastlane Publishing ([`fastlane/`](https://github.com/recloudstream/cloudstream/tree/eb962b4fb7b1387b8de42ec58000cee0a01fe741/fastlane))**): Contains localized metadata, store listings, and changelogs for automated distribution.

---

## 5. Future Architectural Roadmap ([`COMPOSE.md`](https://github.com/recloudstream/cloudstream/blob/eb962b4fb7b1387b8de42ec58000cee0a01fe741/COMPOSE.md))

CloudStream is actively transitioning toward a modern, cross-platform architecture:

```mermaid
graph LR
    A[Current Architecture: Android MVVM + XML ViewBinding] -->|Refactoring Roadmap| B[Future Architecture: Multiplatform MVI + Compose]
    
    subgraph Target State
    B --> C[Single Immutable State Class per Screen]
    B --> D[Sealed Event UI Callbacks]
    B --> E[Compose Multiplatform UI]
    B --> F[Strict KMP-Only Libraries No Pure Java]
    end
```

### 1. Shift from MVVM to MVI (Model-View-Intent)
* Current MVVM exposes multiple separate `LiveData` fields per ViewModel, creating UI synchronization friction.
* The new **MVI** paradigm enforces:
  * A single **immutable State class** representing the complete UI state.
  * A single **Sealed Event class** capturing all UI intents.
  * Complete UI reproducibility and event replaying.

### 2. Full Kotlin Multiplatform (KMP) & Compose Transition
* Eliminates pure Java dependencies in favor of KMP-compatible libraries (`kotlinx-coroutines`, `kotlinx-datetime`, `ksoup`, `ktor`).
* Prepares CloudStream to compile its UI shell via **Compose Multiplatform** for Android, Desktop JVM (Windows/Linux/macOS), Web (Wasm), and iOS targets.
