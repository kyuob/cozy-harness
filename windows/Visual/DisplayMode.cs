using System;
using System.Runtime.InteropServices;

// Disposable hosted runner only. Use an advertised mode, never persist it.
sealed class DisplayMode : IDisposable
{
    [StructLayout(LayoutKind.Explicit, Size=220)]
    struct Mode // DEVMODEW
    {
        [FieldOffset(68)] public ushort size;
        [FieldOffset(168)] public uint bits;
        [FieldOffset(172)] public uint width;
        [FieldOffset(176)] public uint height;
    }
    [DllImport("user32.dll")]
    static extern bool EnumDisplaySettingsW(IntPtr display, int index, ref Mode mode);
    [DllImport("user32.dll")]
    static extern int ChangeDisplaySettingsW(ref Mode mode, uint flags);
    Mode original = new() { size=220 };
    readonly bool changed;

    public DisplayMode()
    {
        if (!EnumDisplaySettingsW(0, -1, ref original)) return;
        Console.WriteLine($"Display initial {original.width}x{original.height}");
        if (original.width>=1920 && original.height>=1080) return;
        var mode = new Mode { size=220 };
        for (int i=0; EnumDisplaySettingsW(0,i,ref mode); i++) {
            if (mode.width!=1920 || mode.height!=1080 || mode.bits!=original.bits) continue;
            if (ChangeDisplaySettingsW(ref mode,2)==0 && ChangeDisplaySettingsW(ref mode,0)==0) {
                changed=true;
                break;
            }
        }
    }
    public void Dispose()
    {
        if (changed && ChangeDisplaySettingsW(ref original,0)!=0)
            throw new InvalidOperationException("Could not restore runner display");
    }
}
