// Render the Cozy cat at each native icon size without a graphics dependency.
import AppKit

func color(_ c: Int) -> NSColor {
    .init(srgbRed: CGFloat((c >> 16) & 255) / 255, green: CGFloat((c >> 8) & 255) / 255,
          blue: CGFloat(c & 255) / 255, alpha: 1)
}
let ink = 0x482840
func round(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> NSBezierPath {
    .init(roundedRect: .init(x: x, y: y, width: w, height: h), xRadius: r, yRadius: r)
}
func paint(_ p: NSBezierPath, _ c: Int, _ width: CGFloat = 0) {
    color(c).setFill(); p.fill()
    if width > 0 { color(ink).setStroke(); p.lineWidth = width; p.lineJoinStyle = .round; p.stroke() }
}
func curve(_ points: [NSPoint], _ c: Int, _ width: CGFloat) {
    let p = NSBezierPath()
    p.move(to: points[0])
    p.curve(to: points[3], controlPoint1: points[1], controlPoint2: points[2])
    p.lineCapStyle = .round; p.lineWidth = width; color(c).setStroke(); p.stroke()
}
func draw() {
    let bg = round(50, 50, 924, 924, 214)
    NSGradient(starting: color(0x623e68), ending: color(0x281e3e))?.draw(in: bg, angle: -90)
    paint(round(142, 161, 740, 332, 158), 0x211731)
    // Toasted ginger ears, cream muzzle, headphones and a glowing terminal.
    curve([.init(x:211,y:534),.init(x:200,y:974),.init(x:824,y:974),.init(x:813,y:534)], 0xf3ae63, 48)
    for x in [CGFloat(293), CGFloat(731)] {
        let ear = NSBezierPath()
        ear.move(to: .init(x:x-87,y:628)); ear.line(to:.init(x:x-30,y:791))
        ear.curve(to:.init(x:x+30,y:791),controlPoint1:.init(x:x-15,y:838),controlPoint2:.init(x:x+15,y:838))
        ear.line(to:.init(x:x+120,y:640)); ear.close(); paint(ear, 0xffb552, 26)
        paint(round(x-26,632,59,112,28), 0xee7460)
    }
    paint(round(198,305,628,418,197), 0xffbd62, 26)
    paint(round(270,320,484,207,104), 0xffe8bf)
    for x in [CGFloat(199),CGFloat(825)] { paint(round(x-47,422,94,190,43),0x74debb,24) }
    for x in [CGFloat(390),CGFloat(634)] {
        paint(round(x-24,519,48,74,24), ink)
        paint(round(x-11,559,17,18,9),0xfff4d5)
        paint(round(x-54,465,95,32,16),0xfa8668)
    }
    for sign in [CGFloat(-1),CGFloat(1)] {
        curve([.init(x:512,y:519),.init(x:512+sign*3,y:466),.init(x:512+sign*59,y:469),.init(x:512+sign*68,y:505)],ink,19)
    }
    paint(round(486,512,52,30,15),ink)
    paint(round(212,201,600,227,51),0x493451,26)
    paint(round(238,219,548,184,34),0x30243d)
    for y in [CGFloat(254),CGFloat(366)] {
        let p = NSBezierPath(); p.move(to:.init(x:400,y:y)); p.line(to:.init(x:474,y:310))
        p.lineWidth = 31; p.lineCapStyle = .round; color(0x85f5ce).setStroke(); p.stroke()
    }
    paint(round(520,242,121,31,14),0x85f5ce)
    paint(round(164,166,696,50,24),0xf59964,20)
}
for n in [16,32,128,256,512] {
    for scale in 1...2 {
        let s = n * scale
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: s, pixelsHigh: s, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
            let ctx = NSGraphicsContext(bitmapImageRep: bitmap) else { exit(1) }
        NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = ctx
        ctx.cgContext.scaleBy(x:CGFloat(s)/1024, y:CGFloat(s)/1024); draw()
        NSGraphicsContext.restoreGraphicsState()
        let suffix = scale == 2 ? "@2x" : ""
        guard let png = bitmap.representation(using:.png, properties:[:]) else { exit(1) }
        try png.write(to:URL(fileURLWithPath:CommandLine.arguments[1]+"/icon_\(n)x\(n)\(suffix).png"))
    }
}
