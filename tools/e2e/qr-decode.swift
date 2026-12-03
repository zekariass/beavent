// Decodes the QR codes in PNG files with macOS's CoreImage detector, for the consumer app's wallet journey (it checks that
// the code drawn on screen decodes to the secret the API holds). Build once and point the journey at it:
//   swiftc -O qr-decode.swift -o /tmp/qr-decode && QR_DECODER=/tmp/qr-decode npm run e2e -- tests/mobile-wallet.spec.ts
// Prints "<path><TAB><text>" for each file ("NONE" when no code is found, "UNREADABLE" when it is not an image).
import Foundation
import CoreImage
import AppKit

for path in CommandLine.arguments.dropFirst() {
    guard let image = NSImage(contentsOfFile: path), let tiff = image.tiffRepresentation,
          let ci = CIImage(data: tiff) else { print("\(path)\tUNREADABLE"); continue }
    let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
    let found = detector.features(in: ci).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
    print("\(path)\t\(found.first ?? "NONE")")
}
