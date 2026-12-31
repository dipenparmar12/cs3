

# **CS3 Desktop: Floating Player and Window Focus Issue**

> **Decision 2026-12-22:** mpv stays attached when the player is minimised; only "Open in separate mpv window" separates it, so the detached native playback in P1 is not adopted. Work and checks: item 2 of the [viewer experience plan](../roadmap/2026-12-22-viewer-experience-plan.md).

After reviewing the updated project source code, I found a specific architectural problem in how we manage floating players, window focus and the Always on Top functionality.

**Our current implementation can pin the entire CloudStream application above other Windows applications instead of pinning only the detached mini player.**

This explains why Alt + Tab may switch focus to another application, but CloudStream continues to appear above it, forcing you to use Windows + D.

> **Checked 2026-12-27:** solved. The main window is no longer kept on top anywhere in the code; only the small floating window is, with its own pin button.

There are two separate concepts that our implementation needs to handle independently:

- **Window focus:** Which application receives keyboard and mouse input.
- **Window Z-order:** Which application appears visually above other applications.

An application can lose focus while still remaining visually above every other application if its Always on Top flag is enabled.

## **1. Problems identified in the existing implementation**

### **1.1. The entire main window is being pinned**

**File:** `desktop/electron/main.ts`

The existing IPC handler explicitly applies Always on Top to the main application window.

```
ipcMain.handle('window:setAlwaysOnTop', async (_, onTop: boolean) => {
  // ...
  mainWindow.setAlwaysOnTop(onTop === true, 'floating');
});
```

This means the entire CloudStream window becomes a topmost Windows application, rather than just the video player.

Even when Windows successfully transfers focus to another application, CloudStream can remain visually above it.

### **1.2. Floating player logic automatically pins the main application**

**File:** `desktop/src/components/player/useFloatingPlayer.ts`

The existing implementation contains this logic:

```
const wanted =
  (alwaysOnTop || mode === 'floating') &&
  isFloating &&
  mode !== 'background' &&
  mode !== 'pip';

void window.cloudstream?.setWindowAlwaysOnTop?.(wanted);
void window.cloudstream?.setMpvOnTop?.(wanted);
```

There are three problems here:

- Floating mode automatically enables Always on Top for the entire application.
- The condition can also pin the main application during in-app mini player mode.
- The main application and MPV engine receive the same pinning instruction, although they represent different window surfaces.

Additionally, `mode === 'floating'` overrides the `alwaysOnTop` preference. Even when that preference is disabled, floating mode can still pin the main window.

### **1.3. We already have an independent floating window**

**File:** `desktop/electron/main.ts`

The application already creates a separate Electron `BrowserWindow` for detached playback.

```
const win = new BrowserWindow({
  frame: false,
  alwaysOnTop: true,
  skipTaskbar: true,
  resizable: true,
  minimizable: false,
  maximizable: false,
  show: false,
});
```

It also has a dedicated IPC handler:

```
floatingPlayerWindow.setAlwaysOnTop(
  onTop === true,
  'floating'
);
```

This is the correct window to pin above other applications.

We do not need to pin the main application when this independent window is responsible for floating playback.

### **1.4. Native MPV playback uses a different floating mechanism**

**File:** `desktop/src/components/VideoPlayer.tsx`

```
if (isNativeEngine) {
  await window.cloudstream?.setMpvOnTop?.(true);
  onHideForFloating?.();
  return;
}
```

When using MPV, the application does not follow the same detached window architecture as HTML5 playback.

Our Windows MPV implementation also uses an embedded Win32 video surface and a separate transparent Electron overlay owned by the main window.

Relevant files:

- `desktop/electron/media/mpvWindowsSurface.ts`
- `desktop/electron/media/mpvOverlayWindow.ts`
- `desktop/electron/media/mpvEngine.ts`

This creates inconsistent window management between native and browser-based playback engines. Pinning MPV is not equivalent to creating an independent mini player when MPV is embedded inside another window.

### **1.5. Potential focus management conflicts**

The existing floating window implementation correctly uses `showInactive()` when automatically opening a mini player in the background.

However, manually opening or reopening an existing floating window calls both `show()` and `focus()`.

We need to ensure that playback updates, source changes, automatic floating transitions and window restoration never unnecessarily reclaim focus from another application.

## **2. Proposed window architecture**

Current architectureProposed architecture

Each window should have its own independent window policy.

| Window type                 | Always on top            | Focus behavior              |
| --------------------------- | ------------------------ | --------------------------- |
| Main application            | Never                    | Standard OS behavior        |
| In-app mini player          | Within app only          | Standard OS behavior        |
| Detached mini player        | Configurable, default on | Only on user interaction    |
| Native MPV floating player  | Configurable             | Only on user interaction    |
| Native MPV controls overlay | Relative to its owner    | No automatic focus stealing |
| Background playback         | No                       | No focus                    |
| Native Picture-in-Picture   | OS managed               | OS managed                  |

## **3. Required implementation changes**

| Priority | Change                                                                          |
| -------- | ------------------------------------------------------------------------------- |
| P0       | Remove main window pinning from `useFloatingPlayer.ts`.                         |
| P0       | Remove or restrict the legacy `window:setAlwaysOnTop` IPC handler.              |
| P0       | Ensure the main window is explicitly unpinned during playback mode transitions. |
| P0       | Restrict Always on Top to the actual detached player window.                    |
| P1       | Implement independent detached playback for the native MPV engine.              |
| P1       | Prevent automatic focus reclamation during playback updates.                    |
| P1       | Centralize window lifecycle and focus management.                               |
| P2       | Add window-state diagnostics and regression tests.                              |

### **Immediate fix**

Remove the application-wide pinning instruction from the floating player hook.

```
// Remove from floating player lifecycle
window.cloudstream?.setWindowAlwaysOnTop?.(wanted);
```

Ensure the main window remains unpinned:

```
mainWindow.setAlwaysOnTop(false);
```

Apply the pinning preference only to the independent floating player:

```
floatingPlayerWindow.setAlwaysOnTop(alwaysOnTop);
```

These changes address the primary identified problem. Native MPV floating behavior still needs its own implementation correction.

## **4. Centralized window management**

Instead of distributing window management across React hooks, IPC handlers and playback engines, introduce a lightweight `WindowManager` in the Electron main process.

This manager should own window creation, destruction, pinning preferences, focus transitions, bounds persistence, fullscreen transitions and cleanup.

React components should request a playback presentation mode rather than directly controlling operating system window flags.

## **5. Window lifecycle requirements**

| User action               | Expected behavior                                                    |
| ------------------------- | -------------------------------------------------------------------- |
| Alt + Tab                 | Selected application immediately appears above CloudStream.          |
| Click another application | Other application receives focus normally.                           |
| Open detached mini player | Only the mini player stays above other applications.                 |
| Click mini player         | Mini player receives focus without raising the main application.     |
| Disable Always on Top     | Mini player behaves like a normal window.                            |
| Minimize main application | Detached playback continues.                                         |
| Return to CloudStream     | Automatically detached player returns to in-app mode, if configured. |
| Change source or episode  | Playback updates without stealing focus.                             |
| Close mini player         | Window flags and resources are cleaned up.                           |
| Playback fails            | No orphaned or permanently pinned windows.                           |
| Restart application       | Main window starts with normal window behavior.                      |

## **6. Regression testing checklist**

#### **Windows acceptance tests**

0/14 verified

Alt + Tab during normal playback

Alt + Tab during in-app mini playback

Alt + Tab during detached HTML5 playback

Alt + Tab during native MPV playback

Switch applications repeatedly without focus stealing

Toggle Always on Top while playing

Switch between HTML5 and MPV engines

Enter and exit fullscreen repeatedly

Minimize and restore the main application

Test Windows + D and restore

Test multiple monitors and different DPI scaling

Close player during buffering or source resolution

Verify playback position, subtitles and audio survive transitions

Verify mainWindow\.isAlwaysOnTop() remains false

## **7. Diagnostics improvements**

Include the following information in our existing debug logs whenever a window changes state:

```
[WindowManager]
window: main
alwaysOnTop: false
focused: false
visible: true
playbackEngine: mpv
presentationMode: detached
transitionReason: user-switched-app
```

For Windows-specific diagnostics, also inspect the native foreground window, `WS_EX_TOPMOST` flags, window ownership and activation events. This will distinguish actual focus stealing from incorrect window stacking.

## **8. Final assessment**

The primary problem is not a missing Alt + Tab implementation or a Windows keyboard shortcut issue. It is the incorrect scope of our Always on Top implementation.

We already have much of the required floating player infrastructure. We should correct its ownership and lifecycle rather than rewrite the entire player.

**The fundamental architectural rule should be: playback presentation must never interfere with the operating system's normal application switching behavior.**

**Verification limitation:** The application-wide pinning defect is confirmed from the supplied source code. I have not executed the Windows application, so additional MPV overlay or focus-related defects require runtime verification. No source files have been modified.



- ".\docs\issues\todo\windows-management (3).svg"
- ".\docs\issues\todo\windows-management (1).svg"
- ".\docs\issues\todo\windows-management (2).svg"