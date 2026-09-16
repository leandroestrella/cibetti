// Extracts evenly spaced PNG frames from a video using macOS's own AVFoundation,
// so turning the mascot animation into a GIF needs no ffmpeg install.
//
//   swift scripts/mascot/frames.swift <video> <out-dir> <fps> <max-size>
//
// Frames are written as <out-dir>/f000.png, f001.png, … at most <max-size> px
// on the longest edge. Swift prints deprecation warnings for the synchronous
// frame API; they are harmless.
import AppKit
import AVFoundation

let args = CommandLine.arguments
guard args.count == 5, let fps = Double(args[3]), let maxSize = Double(args[4]) else {
    print("usage: swift frames.swift <video> <out-dir> <fps> <max-size>")
    exit(1)
}

let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
let generator = AVAssetImageGenerator(asset: asset)
generator.requestedTimeToleranceBefore = .zero
generator.requestedTimeToleranceAfter = .zero
generator.maximumSize = CGSize(width: maxSize, height: maxSize)

let duration = CMTimeGetSeconds(asset.duration)
var index = 0
while Double(index) / fps < duration - 0.001 {
    let time = CMTime(seconds: Double(index) / fps, preferredTimescale: 600)
    let image = try generator.copyCGImage(at: time, actualTime: nil)
    let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!
    try png.write(to: URL(fileURLWithPath: String(format: "%@/f%03d.png", args[2], index)))
    index += 1
}
print("\(index) frames from \(duration)s")
