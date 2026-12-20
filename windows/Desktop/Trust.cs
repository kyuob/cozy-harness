using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace Cozy;

static class Trust
{
    [StructLayout(LayoutKind.Sequential)]
    struct Subject { public uint Size; public IntPtr Path,Handle,SubjectId; }
    [StructLayout(LayoutKind.Sequential)]
    struct Data {
        public uint Size;
        public IntPtr Callback,Client;
        public uint UI,Revocation,Choice;
        public IntPtr File;
        public uint Action;
        public IntPtr State,Link;
        public uint Flags,Context;
        public IntPtr Settings;
    }
    [DllImport("wintrust.dll",ExactSpelling=true)]
    static extern int WinVerifyTrust(IntPtr window,ref Guid action,ref Data data);

    [DllImport("wintrust.dll",ExactSpelling=true)]
    static extern IntPtr WTHelperProvDataFromStateData(IntPtr state);
    [DllImport("wintrust.dll",ExactSpelling=true)]
    static extern IntPtr WTHelperGetProvSignerFromChain(IntPtr provider,uint index,int countersigner,uint counterIndex);
    [DllImport("wintrust.dll",ExactSpelling=true)]
    static extern IntPtr WTHelperGetProvCertFromChain(IntPtr signer,uint index);
    [StructLayout(LayoutKind.Sequential)]
    struct CertificatePrefix { public uint Size;public IntPtr Context; }
    public static string Signer(string path)
    {
        var action=new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
        var file=new Subject{Size=(uint)Marshal.SizeOf<Subject>(),Path=Marshal.StringToCoTaskMemUni(path)};
        var data=new Data{Size=(uint)Marshal.SizeOf<Data>(),UI=2,Choice=1,Action=1,Revocation=1,Flags=0x80,
            File=Marshal.AllocCoTaskMem(Marshal.SizeOf<Subject>())};
        try{
            Marshal.StructureToPtr(file,data.File,false);
            if(WinVerifyTrust(new IntPtr(-1),ref action,ref data)!=0)throw new InvalidDataException();
            var provider=WTHelperProvDataFromStateData(data.State);
            var signer=provider==IntPtr.Zero?IntPtr.Zero:WTHelperGetProvSignerFromChain(provider,0,0,0);
            var leaf=signer==IntPtr.Zero?IntPtr.Zero:WTHelperGetProvCertFromChain(signer,0);
            if(leaf==IntPtr.Zero)throw new InvalidDataException();
            var header=Marshal.PtrToStructure<CertificatePrefix>(leaf);
            if(header.Size<Marshal.SizeOf<CertificatePrefix>()||header.Context==IntPtr.Zero)throw new InvalidDataException();
            using var certificate=new X509Certificate2(header.Context);
            return certificate.GetCertHashString(HashAlgorithmName.SHA256);
        }finally{
            if(data.State!=IntPtr.Zero){data.Action=2;WinVerifyTrust(new IntPtr(-1),ref action,ref data);}
            Marshal.FreeCoTaskMem(data.File);Marshal.FreeCoTaskMem(file.Path);
        }
    }
    public static void Verify(string file,Release release,FileStream stream)
    {
        if(stream.Length!=release.Size || Convert.ToHexStringLower(SHA256.HashData(stream))!=release.Digest ||
            Signer(Environment.ProcessPath!)!=Signer(file))throw new InvalidDataException();
        var info=FileVersionInfo.GetVersionInfo(file);
        if(info.ProductName!="Cozy Harness" || info.ProductVersion!=release.Version.ToString() ||
            info.OriginalFilename!="CozySetup.dll")throw new InvalidDataException();
    }
}
