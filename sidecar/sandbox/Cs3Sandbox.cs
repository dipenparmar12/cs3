// cs3-sandbox.exe: starts the extension runtime inside a Windows AppContainer.
//
//   cs3-sandbox.exe --name NAME [--read DIR]... [--write DIR]... -- PROGRAM ARGS...
//
// Extensions are third-party code. In an AppContainer a process can open only
// what is granted to the container's SID, so the runtime cannot read the
// user's files or the app's own data (history, PIN hashes, server keys), only
// the folders passed here. On top of that, a job object:
//   - allows one process: Runtime.exec and every other child process fail;
//   - refuses the clipboard, other windows' handles and system settings;
//   - ends the runtime when this launcher ends, so killing the launcher (as
//     the app does on quit) never leaves an orphaned JVM.
// Network: the internetClient capability only. Inbound connections and
// devices on a network Windows treats as private are refused; Windows still
// allows loopback (measured 2026-12-09), so the app's local servers each
// require a secret.
//
// stdin, stdout and stderr are handed to the runtime, and nothing else is
// inherited. A setup failure is one stderr line starting "cs3-sandbox: " and
// exit code 86; the app reads that line (desktop/electron/cs3/extensionSandbox.ts).
//
// Built by tools/package/build-sandbox.mjs with the C# compiler that ships
// with the .NET Framework in Windows; it needs no other toolchain.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

static class Cs3Sandbox
{
    const string Prefix = "cs3-sandbox: ";
    const int SetupFailed = 86;
    const string AllApplicationPackages = "S-1-15-2-1";
    const string InternetClient = "S-1-15-3-1";

    static int Main(string[] args)
    {
        try { return Run(args); }
        catch (Exception e)
        {
            Console.Error.WriteLine(Prefix + e.Message);
            return SetupFailed;
        }
    }

    static int Run(string[] args)
    {
        string name = null;
        var read = new List<string>();
        var write = new List<string>();
        int i = 0;
        for (; i < args.Length; i++)
        {
            string a = args[i];
            if (a == "--") { i++; break; }
            if (i + 1 >= args.Length) throw new ArgumentException("missing value for " + a);
            if (a == "--name") name = args[++i];
            else if (a == "--read") read.Add(args[++i]);
            else if (a == "--write") write.Add(args[++i]);
            else throw new ArgumentException("unknown option " + a);
        }
        if (name == null || i >= args.Length)
            throw new ArgumentException("usage: --name NAME [--read DIR] [--write DIR] -- PROGRAM ARGS");

        IntPtr containerSid = ContainerSid(name);
        var sid = new SecurityIdentifier(containerSid);
        foreach (var dir in read) Grant(dir, sid, FileSystemRights.ReadAndExecute);
        foreach (var dir in write) Grant(dir, sid, FileSystemRights.Modify);

        var commandLine = new StringBuilder();
        for (int j = i; j < args.Length; j++)
        {
            if (j > i) commandLine.Append(' ');
            commandLine.Append(Quote(args[j]));
        }
        return Launch(args[i], commandLine, containerSid);
    }

    /// The container's SID: created once, derived from its name afterwards.
    static IntPtr ContainerSid(string name)
    {
        IntPtr sid;
        int hr = CreateAppContainerProfile(name, name, "CloudStream 3 extension runtime", IntPtr.Zero, 0, out sid);
        if (hr == unchecked((int)0x800700B7)) hr = DeriveAppContainerSidFromAppContainerName(name, out sid);
        if (hr != 0) throw new Exception("could not create the AppContainer (0x" + hr.ToString("X8") + ")");
        return sid;
    }

    /// Lets the container use a folder and everything under it. A folder that
    /// already grants it (or every container, as Program Files does) is left
    /// alone, so a system Java needs no change and the ACL is written once.
    static void Grant(string dir, SecurityIdentifier sid, FileSystemRights rights)
    {
        var info = new DirectoryInfo(dir);
        if (!info.Exists) info.Create();
        const InheritanceFlags both = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;
        DirectorySecurity acl;
        try { acl = info.GetAccessControl(AccessControlSections.Access); }
        catch (Exception e) { throw new Exception("could not read the permissions of " + dir + ": " + e.Message); }
        foreach (FileSystemAccessRule rule in acl.GetAccessRules(true, true, typeof(SecurityIdentifier)))
        {
            bool forUs = rule.IdentityReference.Equals(sid) || rule.IdentityReference.Value == AllApplicationPackages;
            if (forUs && rule.AccessControlType == AccessControlType.Allow
                && (rule.FileSystemRights & rights) == rights
                && (rule.InheritanceFlags & both) == both)
                return;
        }
        acl.AddAccessRule(new FileSystemAccessRule(sid, rights, both, PropagationFlags.None, AccessControlType.Allow));
        try { info.SetAccessControl(acl); }
        catch (Exception e) { throw new Exception("could not grant access to " + dir + ": " + e.Message); }
    }

    static int Launch(string program, StringBuilder commandLine, IntPtr containerSid)
    {
        var capability = new SecurityIdentifier(InternetClient);
        byte[] capabilityBytes = new byte[capability.BinaryLength];
        capability.GetBinaryForm(capabilityBytes, 0);
        IntPtr capabilitySid = Marshal.AllocHGlobal(capabilityBytes.Length);
        Marshal.Copy(capabilityBytes, 0, capabilitySid, capabilityBytes.Length);

        var granted = new SID_AND_ATTRIBUTES { Sid = capabilitySid, Attributes = 0x4 /* SE_GROUP_ENABLED */ };
        IntPtr capabilities = Marshal.AllocHGlobal(Marshal.SizeOf(granted));
        Marshal.StructureToPtr(granted, capabilities, false);

        var security = new SECURITY_CAPABILITIES { AppContainerSid = containerSid, Capabilities = capabilities, CapabilityCount = 1 };
        IntPtr securityPtr = Marshal.AllocHGlobal(Marshal.SizeOf(security));
        Marshal.StructureToPtr(security, securityPtr, false);

        // The three standard handles, made inheritable, and only those.
        var handles = new List<IntPtr>();
        foreach (int which in new[] { STD_INPUT, STD_OUTPUT, STD_ERROR })
        {
            IntPtr h = GetStdHandle(which);
            if (h == IntPtr.Zero || h == new IntPtr(-1) || handles.Contains(h)) continue;
            SetHandleInformation(h, 1, 1);
            handles.Add(h);
        }
        IntPtr handleList = Marshal.AllocHGlobal(IntPtr.Size * Math.Max(1, handles.Count));
        for (int k = 0; k < handles.Count; k++) Marshal.WriteIntPtr(handleList, k * IntPtr.Size, handles[k]);

        /*
         * Strict handle checks off. An AppContainer process gets them by
         * default, and they turn a closed handle into a fatal exception instead
         * of an error code. The JDK relies on the error code: OkHttp's cancel
         * closes a socket while another thread is in WSAPoll waiting for it to
         * connect, and with the checks on that killed the whole runtime
         * (EXCEPTION_INVALID_HANDLE in ntdll, exit code 1; five crashes in one
         * evening of 1.0.2, measured 2026-12-12).
         */
        IntPtr mitigation = Marshal.AllocHGlobal(8);
        Marshal.WriteInt64(mitigation, STRICT_HANDLE_CHECKS_ALWAYS_OFF);

        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 3, 0, ref size);
        IntPtr attributes = Marshal.AllocHGlobal(size);
        if (!InitializeProcThreadAttributeList(attributes, 3, 0, ref size)) throw new Win32Exception();
        if (!UpdateProcThreadAttribute(attributes, 0, (IntPtr)PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                securityPtr, (IntPtr)Marshal.SizeOf(security), IntPtr.Zero, IntPtr.Zero))
            throw new Win32Exception();
        if (!UpdateProcThreadAttribute(attributes, 0, (IntPtr)PROC_THREAD_ATTRIBUTE_MITIGATION_POLICY,
                mitigation, (IntPtr)8, IntPtr.Zero, IntPtr.Zero))
            throw new Win32Exception();
        if (handles.Count > 0 && !UpdateProcThreadAttribute(attributes, 0, (IntPtr)PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                handleList, (IntPtr)(IntPtr.Size * handles.Count), IntPtr.Zero, IntPtr.Zero))
            throw new Win32Exception();

        var startup = new STARTUPINFOEX();
        startup.StartupInfo.cb = Marshal.SizeOf(startup);
        startup.StartupInfo.dwFlags = 0x100; // STARTF_USESTDHANDLES
        startup.StartupInfo.hStdInput = GetStdHandle(STD_INPUT);
        startup.StartupInfo.hStdOutput = GetStdHandle(STD_OUTPUT);
        startup.StartupInfo.hStdError = GetStdHandle(STD_ERROR);
        startup.lpAttributeList = attributes;

        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception();
        var limits = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        limits.BasicLimitInformation.LimitFlags =
            0x2000 /* KILL_ON_JOB_CLOSE */ | 0x8 /* ACTIVE_PROCESS */ | 0x400 /* DIE_ON_UNHANDLED_EXCEPTION */;
        limits.BasicLimitInformation.ActiveProcessLimit = 1;
        if (!SetInformationJobObject(job, 9 /* ExtendedLimitInformation */, ref limits, Marshal.SizeOf(limits)))
            throw new Win32Exception();
        // Handles, clipboard read and write, system parameters, display
        // settings, global atoms, desktops and logging off.
        var ui = new JOBOBJECT_BASIC_UI_RESTRICTIONS { UIRestrictionsClass = 0xFF };
        if (!SetInformationJobObjectUi(job, 4 /* BasicUIRestrictions */, ref ui, Marshal.SizeOf(ui)))
            throw new Win32Exception();

        PROCESS_INFORMATION process;
        const uint flags = 0x00080000 /* EXTENDED_STARTUPINFO_PRESENT */ | 0x4 /* CREATE_SUSPENDED */ | 0x08000000 /* CREATE_NO_WINDOW */;
        if (!CreateProcess(program, commandLine, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, null, ref startup, out process))
            throw new Exception("could not start " + program + ": " + new Win32Exception(Marshal.GetLastWin32Error()).Message);
        // Suspended until it is in the job, so it never runs a line unconfined.
        if (!AssignProcessToJobObject(job, process.hProcess))
        {
            string why = new Win32Exception(Marshal.GetLastWin32Error()).Message;
            TerminateProcess(process.hProcess, 1);
            throw new Exception("could not confine " + program + ": " + why);
        }
        ResumeThread(process.hThread);
        WaitForSingleObject(process.hProcess, 0xFFFFFFFF);
        uint code;
        GetExitCodeProcess(process.hProcess, out code);
        return (int)code;
    }

    /// One argument quoted the way CommandLineToArgvW and the C runtime read it.
    static string Quote(string arg)
    {
        if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return arg;
        var quoted = new StringBuilder("\"");
        for (int i = 0; ; i++)
        {
            int slashes = 0;
            while (i < arg.Length && arg[i] == '\\') { slashes++; i++; }
            if (i == arg.Length) { quoted.Append('\\', slashes * 2); break; }
            if (arg[i] == '"') { quoted.Append('\\', slashes * 2 + 1); quoted.Append('"'); }
            else { quoted.Append('\\', slashes); quoted.Append(arg[i]); }
        }
        return quoted.Append('"').ToString();
    }

    // --- Win32 -------------------------------------------------------------

    const int STD_INPUT = -10, STD_OUTPUT = -11, STD_ERROR = -12;
    const int PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002;
    const int PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x00020009;
    const int PROC_THREAD_ATTRIBUTE_MITIGATION_POLICY = 0x00020007;
    const long STRICT_HANDLE_CHECKS_ALWAYS_OFF = 0x2L << 24;

    [StructLayout(LayoutKind.Sequential)] struct SID_AND_ATTRIBUTES { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential)]
    struct SECURITY_CAPABILITIES { public IntPtr AppContainerSid; public IntPtr Capabilities; public uint CapabilityCount; public uint Reserved; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS { public ulong Reads, Writes, Others, ReadBytes, WriteBytes, OtherBytes; }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }
    [StructLayout(LayoutKind.Sequential)] struct JOBOBJECT_BASIC_UI_RESTRICTIONS { public uint UIRestrictionsClass; }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    static extern int CreateAppContainerProfile(string name, string display, string description, IntPtr caps, uint count, out IntPtr sid);
    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string app, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes,
        bool inherit, uint flags, IntPtr environment, string directory, ref STARTUPINFOEX startup, out PROCESS_INFORMATION info);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int size);
    [DllImport("kernel32.dll", SetLastError = true, EntryPoint = "SetInformationJobObject")]
    static extern bool SetInformationJobObjectUi(IntPtr job, int infoClass, ref JOBOBJECT_BASIC_UI_RESTRICTIONS info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
}
