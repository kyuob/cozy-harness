using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;

// Windows Graphics Capture targets exactly one window owned by this process.
// No monitor capture or background reconstruction.
static class WindowFrame
{
    [ComImport, Guid("3628e81b-3cac-4c60-b7f4-23ce0e0c3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IGraphicsCaptureItemInterop
    {
        IntPtr CreateForWindow(IntPtr window, ref Guid iid);
    }

    [DllImport("d3d11.dll")]
    static extern int D3D11CreateDevice(IntPtr adapter, int driver, IntPtr module, uint flags,
        IntPtr levels, uint count, uint sdk, out IntPtr device, IntPtr feature, IntPtr context);
    [DllImport("d3d11.dll")]
    static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgi, out IntPtr device);

    static IDirect3DDevice Device()
    {
        int Create(int type, out IntPtr ptr) =>
            D3D11CreateDevice(0,type,0,0x20,0,0,7,out ptr,0,0);
        if (Create(1,out var native)<0) Marshal.ThrowExceptionForHR(Create(5,out native)); // WARP
        var iid = new Guid("54ec77fa-1377-44e6-8c32-88fd5f44c84c");
        IntPtr dxgi=0, device=0;
        try {
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(native,in iid,out dxgi));
            Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi,out device));
            return WinRT.MarshalInterface<IDirect3DDevice>.FromAbi(device);
        } finally {
            if (device!=0) Marshal.Release(device);
            if (dxgi!=0) Marshal.Release(dxgi);
            Marshal.Release(native);
        }
    }

    public static async Task<BitmapSource> Read(Window window)
    {
        if (!GraphicsCaptureSession.IsSupported()) throw new NotSupportedException("Window capture unavailable");
        var hwnd=new WindowInteropHelper(window).Handle;
        if (!window.IsVisible || hwnd==0) throw new InvalidOperationException("Invisible window");
        var iid = new Guid("79c3f95b-31f7-4ec2-a464-632ef5d30760");
        var ptr = GraphicsCaptureItem.As<IGraphicsCaptureItemInterop>().CreateForWindow(hwnd,ref iid);
        GraphicsCaptureItem item;
        try { item=GraphicsCaptureItem.FromAbi(ptr); } finally { Marshal.Release(ptr); }
        using var device=Device();
        using var pool=Direct3D11CaptureFramePool.CreateFreeThreaded(device,DirectXPixelFormat.B8G8R8A8UIntNormalized,2,item.Size);
        using var session=pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled=false;
        var signal=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        pool.FrameArrived+=(_,_)=>signal.TrySetResult();
        session.StartCapture();
        await signal.Task.WaitAsync(TimeSpan.FromSeconds(10));
        using var frame=pool.TryGetNextFrame() ?? throw new InvalidOperationException("Missing frame");
        using var bitmap=await SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface);
        var w=bitmap.PixelWidth;
        var h=bitmap.PixelHeight;
        if (bitmap.BitmapPixelFormat!=BitmapPixelFormat.Bgra8 || w!=item.Size.Width || h!=item.Size.Height)
            throw new InvalidOperationException("Unexpected frame format");
        var pixels=new byte[checked(w*h*4)];
        var buffer=new Windows.Storage.Streams.Buffer((uint)pixels.Length);
        bitmap.CopyToBuffer(buffer);
        using var reader=DataReader.FromBuffer(buffer);
        reader.ReadBytes(pixels);
        return BitmapSource.Create(w,h,96,96,PixelFormats.Bgra32,null,pixels,w*4);
    }
}
