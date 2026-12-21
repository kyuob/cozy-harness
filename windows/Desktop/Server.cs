using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace Cozy;

sealed class Server : IDisposable
{
    static SafeFileHandle? workerJob;
    internal static void AttachWorker()
    {
        workerJob=CreateJobObjectW(IntPtr.Zero,null);
        var info=new Limits{Flags=0x2000};
        using var current=Process.GetCurrentProcess();
        if(workerJob.IsInvalid || !SetInformationJobObject(workerJob,9,ref info,144) ||
           !AssignProcessToJobObject(workerJob,current.Handle))throw new IOException();
    }
#if COZY_STORE
    internal const string Profile = "CozyHarness.Store";
#else
    internal const string Profile = "CozyHarness";
#endif
    internal static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Profile);
    readonly string access = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    readonly Process process = new();
    readonly SafeFileHandle job = CreateJobObjectW(IntPtr.Zero, null);
    bool started,disposed;
    public event Action? Stopped;
    public Uri Origin { get; private set; } = null!;
    public Uri Page(string flags) => new(Origin, "/?desktop=1&lang=" + Text.Pick("ko","en") + flags + "#cozy=" + access);
    public event Action<bool>? WslStatus;
    async Task Signals()
    {
        try {while(await process.StandardOutput.ReadLineAsync() is string line)
            if(line is "WSL_READY" or "WSL_OFFLINE") WslStatus?.Invoke(line=="WSL_READY");}
        catch(Exception e)when(e is IOException or InvalidOperationException){}
    }
    public async Task Start(string selection,string wsl)
    {
        Directory.CreateDirectory(Data);
        var start = new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory,"CozyService.exe")) {
            WorkingDirectory = AppContext.BaseDirectory, UseShellExecute=false, CreateNoWindow=true,
            RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true
        };
        foreach (var key in new System.Collections.Generic.List<string>(start.Environment.Keys))
            if (key.StartsWith("COZY_", StringComparison.OrdinalIgnoreCase)) start.Environment.Remove(key);
        var env=start.Environment;
        env["HOST"]="127.0.0.1";
        env.Remove("PORT");
        env["COZY_WINDOWS_DESKTOP"]="1";
        env["COZY_GUI"]=Environment.ProcessPath;
        env["COZY_WINDOWS_HOME"]=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        env["COZY_HARNESS_ROOT"]=Path.Combine(AppContext.BaseDirectory,"assets");
        env["COZY_APP_PROVIDERS"]=selection;
        env["COZY_APP_ACCESS"]=access;
        var distro=selection!="none" && System.Text.RegularExpressions.Regex.IsMatch(wsl,@"\A[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}\z")?wsl:"";
        env["COZY_WSL"]=distro;
        env["COZY_HARNESS_STATE_PATH"]=Path.Combine(Data,"cards-"+selection+(distro==""?"":"-wsl-"+distro.ToLowerInvariant())+".json");
        process.StartInfo=start;
        var info = new Limits { Flags=0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (job.IsInvalid || !SetInformationJobObject(job,9,ref info, (uint)Marshal.SizeOf<Limits>())) throw new IOException();
        process.EnableRaisingEvents=true;
        process.Exited+=(_,_)=>{ if(!disposed) Stopped?.Invoke(); };
        started=process.Start();
        if (!started || !AssignProcessToJobObject(job,process.Handle)) throw new IOException();
        process.BeginErrorReadLine();
        process.StandardInput.WriteLine("start");
        process.StandardInput.Close();
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(20));
        while (await process.StandardOutput.ReadLineAsync(timeout.Token) is string line) {
            if (!line.StartsWith("COZY_READY ",StringComparison.Ordinal)) continue;
            if (!ushort.TryParse(line.AsSpan(11),out var port) || port==0) break;
            Origin=new Uri($"http://127.0.0.1:{port}/");
            _=Signals();
            return;
        }
        throw new IOException();
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed=true;
        job.Dispose();
        if (started) {
            try { if (!process.WaitForExit(1200)) process.Kill(true); } catch (InvalidOperationException) {}
            started=false;
        }
        process.Dispose();
    }
    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on Win64.
    [StructLayout(LayoutKind.Explicit, Size=144)]
    struct Limits { [FieldOffset(16)] public uint Flags; }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern SafeFileHandle CreateJobObjectW(IntPtr attributes, string? name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(SafeFileHandle job,int type,ref Limits info,uint length);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(SafeFileHandle job,IntPtr handle);
}
