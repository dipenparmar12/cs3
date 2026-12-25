// cs3-protected-player.exe: shows one page of the app in Microsoft Edge WebView2,
// the browser engine that comes with Windows, inside a window the app owns.
//
// It exists because Electron has no Widevine or PlayReady module and WebView2 has
// both, installed and kept current by Windows itself. The licence and the keys
// stay inside that engine: this program and the app never see either.
//
// It decides nothing. The page (src/protected/) is the player; this file makes the
// window, keeps it the size of its parent, and passes lines of JSON both ways:
//   stdin  -> the page's "message" event        (or to this program: {"host":...})
//   the page's postMessage -> stdout
//
// Compiled by csc.exe from the .NET Framework that ships with Windows, which
// reads C# 5: no string interpolation, no `?.`, no expression bodies.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: System.Reflection.AssemblyTitle("CloudStream 3 protected player")]
[assembly: System.Reflection.AssemblyProduct("CloudStream 3 Desktop")]

internal static class Program
{
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [STAThread]
    private static int Main(string[] args)
    {
        // Per monitor v2, as Electron is. Without it Windows scales our pixels
        // and the picture is soft and the wrong size on a scaled display.
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }

        var options = new Dictionary<string, string>();
        for (int i = 0; i + 1 < args.Length; i += 2) options[args[i]] = args[i + 1];

        if (options.ContainsKey("--check"))
        {
            // Is the engine on this computer? Answers without opening a window.
            try { Wire.Host("runtime", CoreWebView2Environment.GetAvailableBrowserVersionString(null)); return 0; }
            catch (WebView2RuntimeNotFoundException) { Wire.Host("runtime-missing", ""); return 3; }
        }

        if (!options.ContainsKey("--url") || !options.ContainsKey("--data"))
        {
            Wire.Host("error", "usage: --url <page> --data <folder> [--parent <hwnd>]");
            return 2;
        }

        var player = new Player(options);
        player.Start();
        Application.Run();
        return player.ExitCode;
    }
}

/// <summary>One JSON object per line on stdout, whole lines only.</summary>
internal static class Wire
{
    private static readonly object Gate = new object();
    private static readonly Stream Out = Console.OpenStandardOutput();

    public static void Line(string json)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(json.Replace("\r", "").Replace("\n", "") + "\n");
        lock (Gate)
        {
            try { Out.Write(bytes, 0, bytes.Length); Out.Flush(); }
            catch (IOException) { /* the app has gone; stdin says so too */ }
        }
    }

    public static void Host(string name, string detail)
    {
        Line("{\"host\":\"" + name + "\",\"detail\":\"" + Escape(detail) + "\"}");
    }

    private static string Escape(string text)
    {
        var escaped = new StringBuilder();
        foreach (char c in text ?? "")
        {
            if (c == '"' || c == '\\') escaped.Append('\\').Append(c);
            else if (c < ' ') escaped.Append(' ');
            else escaped.Append(c);
        }
        return escaped.ToString();
    }
}

internal sealed class Player : NativeWindow
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")]
    private static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")]
    private static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr window);

    private const int ChildVisibleClip = 0x40000000 | 0x10000000 | 0x02000000 | 0x04000000;

    private readonly string _url;
    private readonly string _data;
    private readonly IntPtr _parent;
    private readonly Form _ownWindow;
    private readonly System.Windows.Forms.Timer _follow = new System.Windows.Forms.Timer();
    private SynchronizationContext _ui;
    private CoreWebView2Controller _controller;
    private readonly Queue<string> _early = new Queue<string>();
    private bool _pageReady;
    private Size _size;
    private bool _closing;

    public int ExitCode;

    public Player(Dictionary<string, string> options)
    {
        _url = options["--url"];
        _data = options["--data"];
        if (options.ContainsKey("--parent"))
        {
            _parent = new IntPtr(long.Parse(options["--parent"]));
        }
        else
        {
            // On its own, for the tests.
            _ownWindow = new Form { Text = "CloudStream 3", ClientSize = new Size(1280, 720), BackColor = Color.Black };
            _ownWindow.FormClosed += delegate { Quit(0); };
            _ownWindow.Show();
            _parent = _ownWindow.Handle;
        }
    }

    public async void Start()
    {
        if (SynchronizationContext.Current == null)
            SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
        _ui = SynchronizationContext.Current;

        try
        {
            Rect area;
            GetClientRect(_parent, out area);
            _size = new Size(Math.Max(1, area.Right), Math.Max(1, area.Bottom));
            CreateHandle(new CreateParams
            {
                Parent = _parent,
                Style = ChildVisibleClip,
                Width = _size.Width,
                Height = _size.Height
            });

            var reader = new Thread(ReadInput) { IsBackground = true, Name = "stdin" };
            reader.Start();
            _follow.Interval = 100;
            _follow.Tick += delegate { Follow(); };
            _follow.Start();

            var environmentOptions = new CoreWebView2EnvironmentOptions(
                // Play without a click: the click happened in the app's own window.
                "--autoplay-policy=no-user-gesture-required " +
                // Load and play while covered or minimised, as mpv does. Without
                // these a film opened behind a dialog never starts: Chromium
                // waits for a page to be seen before it loads any media.
                "--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding");
            CoreWebView2Environment environment =
                await CoreWebView2Environment.CreateAsync(null, _data, environmentOptions);
            _controller = await environment.CreateCoreWebView2ControllerAsync(Handle);
            _controller.DefaultBackgroundColor = Color.Black;
            _controller.Bounds = new Rectangle(Point.Empty, _size);

            CoreWebView2 view = _controller.CoreWebView2;
            CoreWebView2Settings settings = view.Settings;
            settings.AreDevToolsEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.AreHostObjectsAllowed = false;
            settings.IsBuiltInErrorPageEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;

            // One page, the app's own. It goes nowhere, opens nothing, saves nothing.
            view.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
            {
                if (e.Uri != _url) e.Cancel = true;
            };
            view.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
            view.DownloadStarting += delegate(object sender, CoreWebView2DownloadStartingEventArgs e) { e.Cancel = true; };
            view.PermissionRequested += delegate(object sender, CoreWebView2PermissionRequestedEventArgs e)
            {
                // Protected playback asks for its own permission on some computers, and
                // WebView2 has no name for it yet. Anything it can name (camera,
                // location, clipboard) is refused.
                bool unnamed = e.PermissionKind == CoreWebView2PermissionKind.UnknownPermission;
                Wire.Host("permission", e.PermissionKind + (unnamed ? " allowed" : " refused"));
                e.State = unnamed ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
            };
            view.WebMessageReceived += delegate(object sender, CoreWebView2WebMessageReceivedEventArgs e)
            {
                Wire.Line(e.WebMessageAsJson);
            };
            view.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
            {
                if (!e.IsSuccess) { Wire.Host("error", "The player page did not open: " + e.WebErrorStatus); return; }
                _pageReady = true;
                while (_early.Count > 0) view.PostWebMessageAsJson(_early.Dequeue());
            };
            view.ProcessFailed += delegate(object sender, CoreWebView2ProcessFailedEventArgs e)
            {
                Wire.Host("process-failed", e.ProcessFailedKind + " " + e.Reason);
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Quit(5);
            };

            Wire.Host("started", environment.BrowserVersionString);
            view.Navigate(_url);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Wire.Host("runtime-missing", "");
            Quit(3);
        }
        catch (Exception error)
        {
            Wire.Host("error", error.GetType().Name + ": " + error.Message);
            Quit(4);
        }
    }

    /// <summary>A child window hears nothing when a parent in another process is resized.</summary>
    private void Follow()
    {
        if (!IsWindow(_parent)) { Quit(0); return; }
        Rect area;
        if (!GetClientRect(_parent, out area)) return;
        var size = new Size(Math.Max(1, area.Right), Math.Max(1, area.Bottom));
        if (size == _size) return;
        _size = size;
        MoveWindow(Handle, 0, 0, size.Width, size.Height, true);
        if (_controller != null) _controller.Bounds = new Rectangle(Point.Empty, size);
    }

    private void ReadInput()
    {
        using (var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
        {
            string line;
            while ((line = input.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                string message = line;
                _ui.Post(delegate { Deliver(message); }, null);
            }
        }
        // The app closed the pipe or died. Never outlive it.
        _ui.Post(delegate { Quit(0); }, null);
    }

    private void Deliver(string message)
    {
        if (_closing) return;
        if (message == "{\"host\":\"layout\"}") { Follow(); return; }
        if (message == "{\"host\":\"quit\"}") { Quit(0); return; }
        if (!_pageReady) { _early.Enqueue(message); return; }
        try { _controller.CoreWebView2.PostWebMessageAsJson(message); }
        catch (Exception error) { Wire.Host("error", error.GetType().Name + ": " + error.Message); }
    }

    private void Quit(int code)
    {
        if (_closing) return;
        _closing = true;
        ExitCode = code;
        _follow.Stop();
        try { if (_controller != null) _controller.Close(); } catch (Exception) { }
        Application.ExitThread();
    }
}
