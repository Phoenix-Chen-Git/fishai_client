import ApplicationServices
import AppKit
import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers
#if canImport(ScreenCaptureKit)
import ScreenCaptureKit
import VideoToolbox
#endif
#if canImport(Speech)
import Speech
#endif

private let eventTag: Int64 = 0x05C7D1FE
private typealias JSON = [String: Any]

private enum Failure: String, Error {
    case invalidArguments, unknownOperation, unknownKey, mouseAlreadyHeld
    case accessibilityRequired, eventSourceUnavailable, eventCreationFailed
    case cursorUnavailable, cursorWarpFailed, cursorRestoreFailed, interrupted
    case screenRecordingRequired, displayUnavailable, captureFailed, encodingFailed
    case axUnavailable, axTimeout, staleSnapshot, axActionFailed, axNotSettable
}

// Electron sends display IDs as strings, while Quartz uses UInt32.
private struct DisplayID: Decodable {
    let value: CGDirectDisplayID?

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let number = try? container.decode(Int64.self) {
            value = UInt32(exactly: number)
        } else {
            value = UInt32(try container.decode(String.self))
        }
    }
}

private struct Crop: Decodable {
    let x, y, w, h: Double

    func rect(in image: CGImage) throws -> CGRect {
        guard x >= 0, y >= 0, w > 0, h > 0, x + w <= 1000, y + h <= 1000
        else { throw Failure.invalidArguments }
        let width = Double(image.width), height = Double(image.height)
        let left = floor(x * width / 1000), top = floor(y * height / 1000)
        return CGRect(x: left, y: top, width: ceil((x + w) * width / 1000) - left,
                      height: ceil((y + h) * height / 1000) - top)
    }
}

private struct Command: Decodable {
    let id, op: String
    let x, y, x1, y1, x2, y2: Double?
    let button, text, key: String?
    let keys: [String]?
    let count: Int?
    let durationMs: UInt32?
    let dx, dy: Int32?
    let restoreCursor: Bool?
    let wavPath, locale: String?
    let displayId: DisplayID?
    let ox, oy, w, h: Double?
    let fps, maxWidth: Int?
    let quality: Double?
    let crop: Crop?
    let onlyIfChangedSince, sinceSeq: Int64?
    let timeoutMs, settleMs: UInt32?
    let maxElements, snapshotId, elementId: Int?
    let enabled: Bool?

    var hasBounds: Bool { ox != nil || oy != nil || w != nil || h != nil }
}

private func point(_ x: Double?, _ y: Double?) throws -> CGPoint {
    guard let x, let y, x.isFinite, y.isFinite else { throw Failure.invalidArguments }
    return CGPoint(x: x, y: y)
}

private func cursor() throws -> CGPoint {
    guard let position = CGEvent(source: nil)?.location else { throw Failure.cursorUnavailable }
    return position
}

// Physical ANSI positions. Text input uses Unicode instead of the active keyboard layout.
private let keyCodes: [String: CGKeyCode] = [
    "a": 0, "b": 11, "c": 8, "d": 2, "e": 14, "f": 3, "g": 5, "h": 4,
    "i": 34, "j": 38, "k": 40, "l": 37, "m": 46, "n": 45, "o": 31, "p": 35,
    "q": 12, "r": 15, "s": 1, "t": 17, "u": 32, "v": 9, "w": 13, "x": 7, "y": 16, "z": 6,
    "0": 29, "1": 18, "2": 19, "3": 20, "4": 21, "5": 23, "6": 22, "7": 26, "8": 28, "9": 25,
    "return": 36, "enter": 36, "tab": 48, "space": 49, "escape": 53, "esc": 53,
    "backspace": 51, "delete": 51, "forwarddelete": 117, "up": 126, "down": 125,
    "left": 123, "right": 124, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97,
    "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    "minus": 27, "equal": 24, "leftbracket": 33, "rightbracket": 30, "backslash": 42,
    "semicolon": 41, "quote": 39, "comma": 43, "period": 47, "slash": 44, "grave": 50,
    "-": 27, "=": 24, "[": 33, "]": 30, "\\": 42, ";": 41, "'": 39,
    ",": 43, ".": 47, "/": 44, "`": 50,
    "cmd": 55, "meta": 55, "super": 55, "shift": 56,
    "alt": 58, "option": 58, "ctrl": 59, "control": 59,
]

private let modifierFlags: [CGKeyCode: CGEventFlags] = [
    55: .maskCommand, 56: .maskShift, 58: .maskAlternate, 59: .maskControl,
]

private enum Button: String {
    case left, right, middle

    var events: (button: CGMouseButton, down: CGEventType, up: CGEventType) {
        switch self {
        case .left: return (.left, .leftMouseDown, .leftMouseUp)
        case .right: return (.right, .rightMouseDown, .rightMouseUp)
        case .middle: return (.center, .otherMouseDown, .otherMouseUp)
        }
    }
}

// Append a whole scalar at a time, including both units of any surrogate pair.
private func forEachChunk(_ text: String, send: ([UniChar]) throws -> Void) rethrows {
    var chunk = [UniChar]()
    for scalar in text.unicodeScalars {
        if chunk.count + scalar.utf16.count > 20 {
            try send(chunk)
            chunk.removeAll(keepingCapacity: true)
        }
        chunk.append(contentsOf: scalar.utf16)
    }
    if !chunk.isEmpty { try send(chunk) }
}

private final class Input {
    private lazy var source = CGEventSource(stateID: .privateState)
    private let gate = NSCondition()
    private var generation: UInt64 = 0
    private var modifiers = [CGKeyCode]()
    private var mouseDown: (button: Button, count: Int, position: CGPoint)?

    // A stop invalidates both the active action and any input already queued.
    func currentGeneration() -> UInt64 {
        gate.lock()
        defer { gate.unlock() }
        return generation
    }

    // Yield the gate during timed waits so a stop can release a drag immediately.
    private func pause(_ milliseconds: Double) throws {
        let started = generation
        let deadline = Date(timeIntervalSinceNow: milliseconds / 1000)
        while started == generation && deadline.timeIntervalSinceNow > 0 {
            _ = gate.wait(until: deadline)
        }
        if started != generation { throw Failure.interrupted }
    }

    private var flags: CGEventFlags {
        modifiers.reduce([]) { $0.union(modifierFlags[$1] ?? []) }
    }

    private func post(_ event: CGEvent) {
        event.flags = flags
        event.setIntegerValueField(.eventSourceUserData, value: eventTag)
        event.post(tap: .cghidEventTap)
    }

    private func setModifier(_ code: CGKeyCode, down: Bool) throws {
        guard modifiers.contains(code) != down else { return }
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        else { throw Failure.eventCreationFailed }
        if down { modifiers.append(code) } else { modifiers.removeAll { $0 == code } }
        post(event)
    }

    private func stroke(_ code: CGKeyCode, unicode: [UniChar]? = nil) throws {
        guard let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
        else { throw Failure.eventCreationFailed }
        for event in [down, up] {
            if let unicode {
                event.keyboardSetUnicodeString(stringLength: unicode.count, unicodeString: unicode)
            }
            post(event)
        }
    }

    private func press(_ keys: [String]) throws {
        guard !keys.isEmpty else { throw Failure.invalidArguments }
        let codes = try keys.map { key -> CGKeyCode in
            guard let code = keyCodes[key.lowercased()] else { throw Failure.unknownKey }
            return code
        }
        let regular = codes.filter { modifierFlags[$0] == nil }
        guard regular.count <= 1 else { throw Failure.invalidArguments }
        let original = modifiers
        for code in codes where modifierFlags[code] != nil {
            try setModifier(code, down: true)
        }
        if let key = regular.first { try stroke(key) }
        for code in modifiers.reversed() where !original.contains(code) {
            try setModifier(code, down: false)
        }
    }

    private func mouse(_ type: CGEventType, at point: CGPoint, button: Button = .left,
                       count: Int = 1) throws {
        guard let event = CGEvent(mouseEventSource: source, mouseType: type,
                                  mouseCursorPosition: point, mouseButton: button.events.button)
        else { throw Failure.eventCreationFailed }
        if type == button.events.down || type == button.events.up {
            event.setIntegerValueField(.mouseEventClickState, value: Int64(count))
            mouseDown = type == button.events.down ? (button, count, point) : nil
        } else if type == .leftMouseDragged {
            mouseDown?.position = point
        }
        post(event)
    }

    private func releaseAll() {
        if let held = mouseDown {
            try? mouse(held.button.events.up, at: (try? cursor()) ?? held.position,
                       button: held.button, count: held.count)
        }
        for code in modifiers.reversed() { try? setModifier(code, down: false) }
    }

    func cancel() {
        gate.lock()
        generation &+= 1
        releaseAll()
        gate.broadcast()
        gate.unlock()
    }

    func shutdown() -> Never {
        gate.lock()
        releaseAll()
        exit(0)
    }

    // WindowServer routes wheel events by the real cursor in global display coordinates.
    private func warpCursor(to point: CGPoint, failure: Failure = .cursorWarpFailed) throws {
        guard CGWarpMouseCursorPosition(point) == .success else { throw failure }
        try mouse(.mouseMoved, at: point)
    }

    private func scroll(at start: CGPoint, dx: Int, dy: Int) throws {
        let steps = max(1, min(10, Int(ceil(Double(max(abs(dx), abs(dy))) / 60.0))))
        // Difference cumulative positions so both axes finish exactly, even for negative deltas.
        func delta(_ total: Int, at step: Int) -> Int32 {
            Int32(total * step / steps - total * (step - 1) / steps)
        }

        try warpCursor(to: start)
        try pause(14) // Let WindowServer update the window under the cursor.
        for step in 1...steps {
            let stepX = delta(dx, at: step)
            let stepY = delta(dy, at: step)
            guard let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel,
                                      wheelCount: 2, wheel1: stepY, wheel2: stepX, wheel3: 0)
            else { throw Failure.eventCreationFailed }
            event.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
            event.setIntegerValueField(.scrollWheelEventPointDeltaAxis1, value: Int64(stepY))
            event.setIntegerValueField(.scrollWheelEventPointDeltaAxis2, value: Int64(stepX))
            event.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1, value: Double(stepY))
            event.setDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2, value: Double(stepX))
            event.location = start
            post(event)
            if step < steps { try pause(10) } // Yields the gate and checks for cancellation.
        }
    }

    private func pointerAction(_ cmd: Command) throws {
        guard mouseDown == nil else { throw Failure.mouseAlreadyHeld }
        let origin = cmd.restoreCursor == true ? try cursor() : nil
        let start = cmd.op == "drag" ? try point(cmd.x1, cmd.y1) : try point(cmd.x, cmd.y)
        switch cmd.op {
        case "click":
            let count = cmd.count ?? 1
            guard (1...3).contains(count), let button = Button(rawValue: cmd.button ?? "left")
            else { throw Failure.invalidArguments }
            try warpCursor(to: start)
            for click in 1...count {
                try mouse(button.events.down, at: start, button: button, count: click)
                try mouse(button.events.up, at: start, button: button, count: click)
                if click < count { try pause(40) }
            }
        case "drag":
            let end = try point(cmd.x2, cmd.y2)
            let interval = Double(cmd.durationMs ?? 220) / 12
            try warpCursor(to: start)
            try mouse(.leftMouseDown, at: start)
            for step in 1...12 {
                try pause(interval)
                let t = Double(step) / 12
                let progress = t * t * (3 - 2 * t)
                let next = CGPoint(x: start.x * (1 - progress) + end.x * progress,
                                   y: start.y * (1 - progress) + end.y * progress)
                try mouse(.leftMouseDragged, at: next)
            }
            try mouse(.leftMouseUp, at: end)
        case "scroll":
            try scroll(at: start, dx: Int(cmd.dx ?? 0), dy: Int(cmd.dy ?? 0))
        default: throw Failure.unknownOperation
        }
        if let origin {
            try pause(cmd.op == "scroll" ? 25 : 20)
            try warpCursor(to: origin, failure: .cursorRestoreFailed)
        }
    }

    func execute(_ cmd: Command, submitted: UInt64) throws -> JSON {
        switch cmd.op {
        case "doctor", "cursor":
            let p = try cursor()
            let location = ["x": p.x, "y": p.y]
            if cmd.op == "cursor" { return location }
            return ["platform": "darwin", "version": "1.0.0", "cursor": location,
                    "accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess()]
        case "move", "click", "drag", "scroll", "type", "press", "hold", "release":
            break
        default: throw Failure.unknownOperation
        }

        guard AXIsProcessTrusted() else { throw Failure.accessibilityRequired }
        // The host may have obtained Accessibility permission since launch.
        monitor.startIfNeeded()
        gate.lock()
        defer { gate.unlock() }
        guard submitted == generation else { throw Failure.interrupted }
        guard source != nil else { throw Failure.eventSourceUnavailable }
        do {
            switch cmd.op {
            case "move":
                try mouse(mouseDown == nil ? .mouseMoved : .leftMouseDragged, at: point(cmd.x, cmd.y))
            case "click", "drag", "scroll":
                try pointerAction(cmd)
            case "type":
                guard let text = cmd.text else { throw Failure.invalidArguments }
                var first = true
                try forEachChunk(text) { chunk in
                    if !first { try pause(8) }
                    try stroke(0, unicode: chunk)
                    first = false
                }
            case "press":
                try press(cmd.keys ?? [])
            case "hold", "release":
                guard let key = cmd.key?.lowercased() else { throw Failure.invalidArguments }
                let down = cmd.op == "hold"
                if key == "mouse" {
                    if down != (mouseDown != nil) {
                        try mouse(down ? .leftMouseDown : .leftMouseUp, at: cursor())
                    }
                } else {
                    guard let code = keyCodes[key], modifierFlags[code] != nil else { throw Failure.unknownKey }
                    try setModifier(code, down: down)
                }
            default: throw Failure.unknownOperation
            }
        } catch {
            if error as? Failure == .eventCreationFailed { releaseAll() }
            throw error
        }
        return [:]
    }
}

private let input = Input()
private let outputLock = NSLock()

// Input, the Escape tap and detached speech tasks all write complete JSON lines here.
private func emit(_ object: JSON) {
    guard var line = try? JSONSerialization.data(withJSONObject: object) else { return }
    line.append(0x0A)
    outputLock.lock()
    let written = line.withUnsafeBytes { fwrite($0.baseAddress, 1, $0.count, stdout) }
    let flushed = fflush(stdout)
    outputLock.unlock()
    if written != line.count || flushed != 0 { input.shutdown() }
}

private let pending = DispatchGroup()

// MARK: - Display capture

private func uptimeMs() -> Int64 {
    Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000)
}

// Bound framework callbacks while leaving the main run loop and stdin free.
// A late callback owns only its result, never the current watcher or AX snapshot.
private func timedResult<T>(until deadline: DispatchTime,
                            _ start: (@escaping (T?) -> Void) -> Void) -> T? {
    let ready = DispatchSemaphore(value: 0)
    var result: T?
    start { value in
        result = value
        ready.signal()
    }
    guard ready.wait(timeout: deadline) == .success else { return nil }
    return result
}

private func isFish(_ bundle: String?, _ name: String?, _ pid: pid_t) -> Bool {
    bundle == "app.fishai.client" || name == "Fish AI" ||
        (pid == getppid() && bundle == "com.github.Electron")
}

private struct Display: Equatable {
    let id: CGDirectDisplayID
    let bounds: CGRect

    init(_ cmd: Command) throws {
        if let number = cmd.displayId?.value, CGDisplayIsActive(number) != 0 {
            id = number
        } else if cmd.hasBounds {
            var ids = [CGDirectDisplayID](repeating: 0, count: 64)
            var count: UInt32 = 0
            guard CGGetActiveDisplayList(UInt32(ids.count), &ids, &count) == .success,
                  let match = ids.prefix(Int(count)).first(where: { number in
                      let rect = CGDisplayBounds(number)
                      return (cmd.ox == nil || cmd.ox == rect.minX) &&
                             (cmd.oy == nil || cmd.oy == rect.minY) &&
                             (cmd.w == nil || cmd.w == rect.width) &&
                             (cmd.h == nil || cmd.h == rect.height)
                  }) else { throw Failure.displayUnavailable }
            id = match
        } else if cmd.displayId == nil {
            id = CGMainDisplayID()
        } else {
            throw Failure.displayUnavailable
        }
        bounds = CGDisplayBounds(id)
        guard id != kCGNullDirectDisplay, !bounds.isEmpty else { throw Failure.displayUnavailable }
    }

    init(containingMostOf window: CGRect) throws {
        var ids = [CGDirectDisplayID](repeating: 0, count: 64)
        var count: UInt32 = 0
        func area(_ id: CGDirectDisplayID) -> CGFloat {
            let visible = CGDisplayBounds(id).intersection(window)
            return visible.width * visible.height
        }
        guard CGGetDisplaysWithRect(window, UInt32(ids.count), &ids, &count) == .success,
              let match = ids.prefix(Int(count)).max(by: { area($0) < area($1) })
        else { throw Failure.displayUnavailable }
        id = match
        bounds = CGDisplayBounds(match)
    }
}

private enum ScreenImage {
    static func scaled(_ image: CGImage, scale: Double) throws -> CGImage {
        guard scale < 1 else { return image }
        let w = max(1, Int((Double(image.width) * scale).rounded()))
        let h = max(1, Int((Double(image.height) * scale).rounded()))
        guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        else { throw Failure.encodingFailed }
        context.interpolationQuality = .low
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let scaled = context.makeImage() else { throw Failure.encodingFailed }
        return scaled
    }

    static func jpeg(_ image: CGImage, quality: Double) throws -> JSON {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw Failure.encodingFailed }
        CGImageDestinationAddImage(destination, image,
            [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw Failure.encodingFailed }
        return ["base64": data.base64EncodedString(),
                "shotSize": ["width": image.width, "height": image.height]]
    }

    static func luma(_ image: CGImage) -> [UInt8]? {
        let width = 256, height = 160
        var pixels = [UInt8](repeating: 0, count: width * height)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(data: buffer.baseAddress, width: width, height: height,
                    bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                    bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            context.interpolationQuality = .low
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        return drawn ? pixels : nil
    }

    static func changed(_ previous: [UInt8], _ next: [UInt8]) -> Bool {
        guard previous.count == next.count else { return true }
        let limit = next.count * 35 / 10_000
        var count = 0
        for i in next.indices where abs(Int(next[i]) - Int(previous[i])) > 8 {
            count += 1
            if count > limit { return true }
        }
        return false
    }

    static func legacy(_ display: Display) -> CGImage? {
        #if FISH_SCK_ONLY
        return nil
        #else
        // The Quartz capture entry point was removed in macOS 15.
        if #available(macOS 15, *) { return nil }
        return CGDisplayCreateImage(display.id)
        #endif
    }
}

#if canImport(ScreenCaptureKit)
@available(macOS 12.3, *)
private final class ScreenSource: NSObject, SCStreamOutput {
    private let filter: SCContentFilter
    private let configuration = SCStreamConfiguration()
    private var stream: SCStream?
    private let receive: (CGImage) -> Void

    init(display: Display, fps: Int, deadline: DispatchTime, receive: @escaping (CGImage) -> Void) throws {
        guard let content: SCShareableContent = timedResult(until: deadline, { finish in
            SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { value, _ in
                finish(value)
            }
        }), let target = content.displays.first(where: { $0.displayID == display.id })
        else { throw Failure.captureFailed }
        let fish = content.applications.filter { isFish($0.bundleIdentifier, $0.applicationName, $0.processID) }
        // Keep the main client window, excluding floating overlays even if created after start.
        let ordinary = content.windows.filter { window in
            window.windowLayer == 0 && fish.contains { $0.processID == window.owningApplication?.processID }
        }
        filter = SCContentFilter(display: target, excludingApplications: fish, exceptingWindows: ordinary)
        self.receive = receive
        super.init()
        let mode = CGDisplayCopyDisplayMode(display.id)
        var w = mode?.pixelWidth ?? target.width, h = mode?.pixelHeight ?? target.height
        if (w > h) != (display.bounds.width > display.bounds.height) { swap(&w, &h) }
        configuration.width = w
        configuration.height = h
        configuration.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
        configuration.pixelFormat = kCVPixelFormatType_32BGRA
        configuration.showsCursor = false
        configuration.queueDepth = 3
    }

    func start(queue: DispatchQueue, deadline: DispatchTime) throws {
        let stream = SCStream(filter: filter, configuration: configuration, delegate: nil)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        self.stream = stream
        let started = timedResult(until: deadline) { finish in
            stream.startCapture { error in finish(error == nil) }
        }
        guard started == true else {
            stop()
            throw Failure.captureFailed
        }
    }

    func stop() {
        guard let stream else { return }
        self.stream = nil
        try? stream.removeStreamOutput(self, type: .screen)
        let _: Void? = timedResult(until: .now() + .milliseconds(250)) { finish in
            stream.stopCapture { _ in finish(()) }
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid,
              let info = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
                  as? [[SCStreamFrameInfo: Any]],
              let status = info.first?[.status] as? Int,
              status == SCFrameStatus.complete.rawValue || status == SCFrameStatus.started.rawValue,
              let buffer = sample.imageBuffer else { return }
        var image: CGImage?
        if VTCreateCGImageFromCVPixelBuffer(buffer, options: nil, imageOut: &image) == noErr, let image {
            receive(image)
        }
    }

    static func screenshot(_ display: Display, queue: DispatchQueue) throws -> CGImage? {
        let deadline = DispatchTime.now() + .milliseconds(1200)
        let ready = DispatchSemaphore(value: 0)
        var first: CGImage?
        let source = try ScreenSource(display: display, fps: 1, deadline: deadline) { image in
            guard first == nil else { return }
            first = image
            ready.signal()
        }
        #if !FISH_LEGACY_CAPTURE_SDK
        if #available(macOS 14, *) {
            return timedResult(until: deadline) { finish in
                SCScreenshotManager.captureImage(contentFilter: source.filter,
                                                configuration: source.configuration) { value, _ in
                    finish(value)
                }
            }
        }
        #endif
        // macOS 12.3–13 has streaming but no single-frame API. Use the same
        // overlay filter and native pixel size for a one-shot stream.
        try source.start(queue: queue, deadline: deadline)
        defer { source.stop() }
        guard ready.wait(timeout: deadline) == .success else { return nil }
        return first
    }
}
#endif

// A single native-resolution frame per source. The samples queue owns luma history,
// the command queue owns JPEGs and stream lifetime, and 'updates' protects publication.
private final class Screens {
    private struct Frame {
        let image: CGImage
        let seq, capturedAt, receivedMs: Int64
    }

    private final class Slot {
        let display: Display
        let watchWidth: Int?
        var previous = [UInt8]()
        var frame: Frame?
        var jpeg: (seq: Int64, width: Int, quality: Double, payload: JSON)?

        init(_ display: Display, watchWidth: Int? = nil) {
            self.display = display
            self.watchWidth = watchWidth
        }
    }

    private let samples = DispatchQueue(label: "app.fishai.native.frames", autoreleaseFrequency: .workItem)
    private let updates = NSCondition()
    private var watch: Slot?
    private var cold: Slot?
    private var stopSource: (() -> Void)?
    private var sequence: Int64 = 0
    private var observedSeq: Int64 = 0
    private var changedAtMs: Int64 = 0

    private func accept(_ image: CGImage, into slot: Slot) {
        guard let pixels = ScreenImage.luma(image) else { return }
        let changed = ScreenImage.changed(slot.previous, pixels)
        slot.previous = pixels
        let now = uptimeMs()
        updates.lock()
        defer { updates.unlock() }
        guard slot.watchWidth == nil || watch === slot else { return }
        if changed {
            sequence += 1
            // A one-off grab of another monitor must not wake the watched display's waiters.
            if watch == nil || watch === slot {
                observedSeq = sequence
                changedAtMs = now
                updates.broadcast()
            }
        }
        slot.frame = Frame(image: image, seq: changed ? sequence : (slot.frame?.seq ?? sequence),
                           capturedAt: Int64(Date().timeIntervalSince1970 * 1000), receivedMs: now)
    }

    func stop() {
        updates.lock()
        watch = nil
        updates.unlock()
        stopSource?()
        stopSource = nil
        cold = nil
    }

    func start(_ cmd: Command) throws -> JSON {
        let fps = cmd.fps ?? 4, width = cmd.maxWidth ?? 896
        guard (1...60).contains(fps), width > 0 else { throw Failure.invalidArguments }
        guard CGPreflightScreenCaptureAccess() else { throw Failure.screenRecordingRequired }
        let slot = Slot(try Display(cmd), watchWidth: width)
        stop()
        updates.lock()
        watch = slot
        updates.unlock()
        var backend = "cg"
        #if canImport(ScreenCaptureKit)
        if #available(macOS 12.3, *) {
            let deadline = DispatchTime.now() + .milliseconds(1250)
            do {
                let source = try ScreenSource(display: slot.display, fps: fps, deadline: deadline) { [weak self] image in
                    self?.accept(image, into: slot)
                }
                try source.start(queue: samples, deadline: deadline)
                stopSource = { source.stop() }
                backend = "sck"
            } catch {
                if #available(macOS 15, *) {
                    stop()
                    throw Failure.captureFailed
                }
            }
        }
        #endif
        if stopSource == nil {
            guard let first = ScreenImage.legacy(slot.display) else {
                stop()
                throw Failure.captureFailed
            }
            samples.sync { accept(first, into: slot) }
            let timer = DispatchSource.makeTimerSource(queue: samples)
            let interval = DispatchTimeInterval.nanoseconds(1_000_000_000 / fps)
            timer.schedule(deadline: .now() + interval, repeating: interval, leeway: .milliseconds(5))
            timer.setEventHandler { [weak self] in
                if let image = ScreenImage.legacy(slot.display) { self?.accept(image, into: slot) }
            }
            timer.resume()
            stopSource = { timer.cancel() }
        }
        updates.lock()
        // Give a pipelined first grab a chance to use the stream without a second capture.
        if slot.frame == nil { _ = updates.wait(until: Date(timeIntervalSinceNow: 0.2)) }
        let seq = observedSeq
        updates.unlock()
        return ["backend": backend, "seq": seq]
    }

    private func freshImage(_ display: Display) throws -> CGImage {
        #if canImport(ScreenCaptureKit)
        if #available(macOS 12.3, *),
           let image = try? ScreenSource.screenshot(display, queue: samples) { return image }
        #endif
        guard let image = ScreenImage.legacy(display) else { throw Failure.captureFailed }
        return image
    }

    private func frame(for slot: Slot) throws -> Frame {
        updates.lock()
        let cached = slot.frame
        updates.unlock()
        if slot.watchWidth != nil, let cached, uptimeMs() - cached.receivedMs < 2000 { return cached }
        let image = try freshImage(slot.display)
        return try samples.sync {
            // Don't overwrite a newer stream sample that arrived during the screenshot.
            if slot.frame?.receivedMs == cached?.receivedMs { accept(image, into: slot) }
            guard let current = slot.frame, uptimeMs() - current.receivedMs < 2000
            else { throw Failure.captureFailed }
            return current
        }
    }

    func grab(_ cmd: Command) throws -> JSON {
        guard CGPreflightScreenCaptureAccess() else { throw Failure.screenRecordingRequired }
        let display = try Display(cmd)
        let slot: Slot
        if let watch, watch.display == display {
            slot = watch
        } else if let cold, cold.display == display {
            slot = cold
        } else {
            slot = Slot(display)
            cold = slot
        }
        let frame = try frame(for: slot)
        var reply: JSON = ["seq": frame.seq, "capturedAt": frame.capturedAt]
        if cmd.crop == nil, let since = cmd.onlyIfChangedSince, frame.seq <= since {
            reply["unchanged"] = true
            return reply
        }
        let payload: JSON
        if let crop = cmd.crop {
            let rect = try crop.rect(in: frame.image)
            guard let region = frame.image.cropping(to: rect) else { throw Failure.invalidArguments }
            let scale = 1024.0 / Double(max(region.width, region.height))
            payload = try ScreenImage.jpeg(ScreenImage.scaled(region, scale: scale), quality: 0.82)
            reply["crop"] = ["x": crop.x, "y": crop.y, "w": crop.w, "h": crop.h]
        } else {
            let width = cmd.maxWidth ?? slot.watchWidth ?? 896, quality = cmd.quality ?? 0.72
            guard width > 0, (0...1).contains(quality) else { throw Failure.invalidArguments }
            if let jpeg = slot.jpeg, jpeg.seq == frame.seq, jpeg.width == width, jpeg.quality == quality {
                payload = jpeg.payload
            } else {
                let scaled = try ScreenImage.scaled(frame.image, scale: Double(width) / Double(frame.image.width))
                payload = try ScreenImage.jpeg(scaled, quality: quality)
                slot.jpeg = (frame.seq, width, quality, payload)
            }
        }
        reply["displaySize"] = ["width": display.bounds.width, "height": display.bounds.height]
        reply["displayId"] = String(display.id)
        reply["origin"] = ["x": display.bounds.minX, "y": display.bounds.minY]
        reply.merge(payload) { _, new in new }
        return reply
    }

    func waitForSettle(_ cmd: Command) {
        let start = uptimeMs()
        let deadline = start + Int64(cmd.timeoutMs ?? 900)
        let settle = Int64(cmd.settleMs ?? 110)
        updates.lock()
        let since = cmd.sinceSeq ?? observedSeq
        updates.unlock()
        pending.enter()
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            defer { pending.leave() }
            updates.lock()
            while true {
                let now = uptimeMs()
                let wake = observedSeq > since ? min(deadline, changedAtMs + settle) : deadline
                if now >= wake { break }
                _ = updates.wait(until: Date(timeIntervalSinceNow: Double(wake - now) / 1000))
            }
            let seq = observedSeq
            updates.unlock()
            emit(["id": cmd.id, "ok": true, "changed": seq > since, "seq": seq, "elapsedMs": uptimeMs() - start])
        }
    }
}

private let screens = Screens()

// MARK: - Accessibility

private func axAttribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

private func axAttributes(_ element: AXUIElement, _ names: [String]) -> [Any]? {
    var result: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(element, names as CFArray, [], &result) == .success,
          let values = result as? [Any], values.count == names.count else { return nil }
    return values
}

private func axUnpack<T>(_ item: Any, _ type: AXValueType, _ value: inout T) -> Bool {
    guard CFGetTypeID(item as CFTypeRef) == AXValueGetTypeID() else { return false }
    let boxed = item as! AXValue
    guard AXValueGetType(boxed) == type else { return false }
    return withUnsafeMutablePointer(to: &value) { AXValueGetValue(boxed, type, $0) }
}

// No AXValue attribute is included in the metadata request. A missing subrole
// is common, but a failed or ambiguous security check must fail closed.
private func publicRole(_ metadata: [Any]) -> String? {
    guard let role = metadata[0] as? String, !role.isEmpty else { return nil }
    let subrole = metadata[1] as? String
    if subrole == nil && !(metadata[1] is NSNull) {
        var error = AXError.failure
        guard axUnpack(metadata[1], .axError, &error),
              error == .attributeUnsupported || error == .noValue else { return nil }
    }
    for name in [role, subrole ?? ""] {
        let lower = name.lowercased()
        if lower.contains("secure") || lower.contains("password") { return nil }
    }
    return subrole == "AXSearchField" || subrole == "AXTab" ? subrole : role
}

private func axRect(_ position: Any, _ size: Any) -> CGRect? {
    var origin = CGPoint.zero, extent = CGSize.zero
    guard axUnpack(position, .cgPoint, &origin), axUnpack(size, .cgSize, &extent),
          origin.x.isFinite, origin.y.isFinite, extent.width.isFinite, extent.height.isFinite,
          extent.width > 0, extent.height > 0 else { return nil }
    return CGRect(origin: origin, size: extent)
}

private struct Snapshot {
    var reply: JSON
    var handles = [Int: AXUIElement]()
}

private struct TreeReader {
    private static let roles: Set<String> = [
        "AXButton", "AXLink", "AXTextField", "AXTextArea", "AXSearchField", "AXMenuItem",
        "AXPopUpButton", "AXCheckBox", "AXRadioButton", "AXTab", "AXComboBox", "AXSlider",
        "AXStaticText", "AXHeading",
    ]
    let deadline: Int64

    // AX timeouts are per object. Apply the remaining budget to every remote
    // element, including those returned by AXChildren and AXWindows.
    private func prepare(_ element: AXUIElement) -> Bool {
        let left = deadline - uptimeMs()
        return left > 0 && AXUIElementSetMessagingTimeout(element, Float(min(left, 15)) / 1000) == .success
    }

    private func children(_ element: AXUIElement, key: String, limit: Int) -> [AXUIElement] {
        var values: CFArray?
        guard limit > 0, prepare(element),
              AXUIElementCopyAttributeValues(element, key as CFString, 0, limit, &values) == .success,
              let values else { return [] }
        return (values as NSArray).compactMap { item in
            guard CFGetTypeID(item as CFTypeRef) == AXUIElementGetTypeID() else { return nil }
            return (item as! AXUIElement)
        }
    }

    private func window(_ app: NSRunningApplication, on bounds: CGRect?) -> AXUIElement? {
        let root = AXUIElementCreateApplication(app.processIdentifier)
        func intersects(_ element: AXUIElement) -> Bool {
            guard let bounds else { return true }
            guard prepare(element), let values = axAttributes(element, [kAXPositionAttribute, kAXSizeAttribute]),
                  let frame = axRect(values[0], values[1]) else { return false }
            return frame.intersects(bounds)
        }
        guard prepare(root) else { return nil }
        if let focused = axAttribute(root, kAXFocusedWindowAttribute),
           CFGetTypeID(focused) == AXUIElementGetTypeID() {
            let element = focused as! AXUIElement
            if intersects(element) { return element }
        }
        return children(root, key: kAXWindowsAttribute, limit: 32).first(where: intersects)
    }

    private func target(on bounds: CGRect?) -> (NSRunningApplication, AXUIElement)? {
        let front = NSWorkspace.shared.frontmostApplication
        func fish(_ app: NSRunningApplication) -> Bool {
            isFish(app.bundleIdentifier, app.localizedName, app.processIdentifier)
        }
        if let front, !fish(front), let root = window(front, on: bounds) { return (front, root) }
        // A Fish panel may be frontmost, or the focused app may be on another display.
        // Quartz lists visible windows in front-to-back order without activating them.
        let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                 kCGNullWindowID) as? [JSON] ?? []
        var tried = Set<pid_t>()
        for info in windows {
            if uptimeMs() >= deadline { break }
            guard info[kCGWindowLayer as String] as? Int == 0,
                  let rect = info[kCGWindowBounds as String] as? [String: Any],
                  let frame = CGRect(dictionaryRepresentation: rect as CFDictionary),
                  bounds.map({ frame.intersects($0) }) ?? true,
                  let pid = info[kCGWindowOwnerPID as String] as? pid_t, pid != front?.processIdentifier,
                  tried.insert(pid).inserted, let app = NSRunningApplication(processIdentifier: pid),
                  !fish(app), let root = window(app, on: bounds) else { continue }
            return (app, root)
        }
        if let front, fish(front), let root = window(front, on: bounds) { return (front, root) }
        return nil
    }

    private func control(_ element: AXUIElement, id: Int, role: String, label: String,
                         rect: CGRect, bounds: CGRect) -> JSON {
        let sx = 1000 / bounds.width, sy = 1000 / bounds.height
        var actions: CFArray?
        if prepare(element) { AXUIElementCopyActionNames(element, &actions) }
        return ["id": id, "role": role, "label": String(label.prefix(200)),
                "x": (rect.minX - bounds.minX) * sx, "y": (rect.minY - bounds.minY) * sy,
                "w": rect.width * sx, "h": rect.height * sy,
                "cx": (rect.midX - bounds.minX) * sx, "cy": (rect.midY - bounds.minY) * sy,
                "actions": actions as? [String] ?? []]
    }

    func read(_ cmd: Command) throws -> Snapshot {
        guard AXIsProcessTrusted() else { throw Failure.accessibilityRequired }
        let requested = cmd.displayId != nil || cmd.hasBounds ? try Display(cmd) : nil
        guard let (app, root) = target(on: requested?.bounds), prepare(root),
              let window = axAttributes(root, [kAXPositionAttribute, kAXSizeAttribute, kAXTitleAttribute]),
              let windowFrame = axRect(window[0], window[1]) else { throw Failure.axUnavailable }
        let display = try requested ?? Display(containingMostOf: windowFrame)
        let bounds = display.bounds
        var snapshot = Snapshot(reply: [
            "app": app.localizedName ?? "", "pid": app.processIdentifier, "coordSpace": "norm1000",
            "displayId": String(display.id), "windowTitle": window[2] as? String ?? "",
        ])
        let limit = min(400, max(0, cmd.maxElements ?? 48))
        let keys = [kAXRoleAttribute, kAXSubroleAttribute, kAXPositionAttribute, kAXSizeAttribute,
                    kAXHiddenAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute]
        var queue = [(root, 0)]
        var index = 0, elements = [JSON](), summary = ""
        while index < queue.count && uptimeMs() < deadline {
            let (element, depth) = queue[index]
            index += 1
            guard prepare(element), let values = axAttributes(element, keys),
                  let role = publicRole(values), values[4] as? Bool != true else { continue }
            if depth < 10 && role != "AXStaticText" {
                for child in children(element, key: kAXChildrenAttribute, limit: 400 - queue.count) {
                    queue.append((child, depth + 1))
                }
            }
            guard Self.roles.contains(role), let frame = axRect(values[2], values[3]) else { continue }
            let rect = frame.intersection(bounds).intersection(windowFrame)
            guard !rect.isEmpty else { continue }
            let isText = role == "AXStaticText" || role == "AXHeading"
            var label = values[5...7].compactMap { $0 as? String }.first { !$0.isEmpty } ?? ""
            // Never fetch AXValue for input fields, even to build a label.
            if isText, prepare(element), let text = axAttribute(element, kAXValueAttribute) as? String, !text.isEmpty {
                label = text
            }
            label = String(label.prefix(1500)).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
            if isText && !label.isEmpty && summary.count < 1500 {
                if !summary.isEmpty { summary.append("\n") }
                summary += label.prefix(1500 - summary.count)
            }
            if elements.count < limit {
                let id = elements.count + 1
                elements.append(control(element, id: id, role: role, label: label, rect: rect, bounds: bounds))
                snapshot.handles[id] = element
            }
            if elements.count >= limit && summary.count >= 1500 { break }
        }
        snapshot.reply["elements"] = elements
        snapshot.reply["textSummary"] = summary
        return snapshot
    }
}

private final class Accessibility {
    private let reader = DispatchQueue(label: "app.fishai.native.ax", autoreleaseFrequency: .workItem)
    private var snapshotID = 0
    private var handles = [Int: AXUIElement]()

    func tree(_ cmd: Command) throws -> JSON {
        snapshotID += 1
        handles.removeAll()
        // Leave room in the 120 ms budget for timer coalescing and the reply.
        // Only the command queue publishes snapshots, even if a workspace query stalls.
        let deadline = DispatchTime.now() + .milliseconds(105)
        let traversal = TreeReader(deadline: uptimeMs() + 100)
        let result: Result<Snapshot, Error>? = timedResult(until: deadline) { finish in
            reader.async {
                guard uptimeMs() < traversal.deadline else { return finish(.failure(Failure.axTimeout)) }
                finish(Result { try traversal.read(cmd) })
            }
        }
        guard let result else { throw Failure.axTimeout }
        var snapshot = try result.get()
        handles = snapshot.handles
        snapshot.reply["snapshotId"] = snapshotID
        return snapshot.reply
    }

    func act(_ cmd: Command) throws -> JSON {
        guard let id = cmd.elementId else { throw Failure.invalidArguments }
        guard cmd.snapshotId == nil || cmd.snapshotId == snapshotID, let element = handles[id]
        else { throw Failure.staleSnapshot }
        guard AXIsProcessTrusted(), AXUIElementSetMessagingTimeout(element, 0.25) == .success,
              let metadata = axAttributes(element, [kAXRoleAttribute, kAXSubroleAttribute]),
              publicRole(metadata) != nil else { throw Failure.axUnavailable }
        if cmd.op == "ax_press" {
            guard AXUIElementPerformAction(element, kAXPressAction as CFString) == .success
            else { throw Failure.axActionFailed }
        } else {
            guard let text = cmd.text else { throw Failure.invalidArguments }
            var settable = DarwinBoolean(false)
            guard AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success,
                  settable.boolValue else { throw Failure.axNotSettable }
            guard AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, text as CFString) == .success
            else { throw Failure.axActionFailed }
        }
        return ["usedBackground": true]
    }
}

private let accessibility = Accessibility()

private func speechFallback(_ id: String, _ reason: String) {
    emit(["id": id, "ok": false, "fallback": true, "error": reason])
}

#if canImport(Speech) && !FISH_LEGACY_SPEECH_SDK
@available(macOS 26.0, *)
private func finalText(from transcriber: SpeechTranscriber, separator: String) async throws -> String {
    var segments = [String]()
    for try await result in transcriber.results where result.isFinal {
        let segment = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
        if !segment.isEmpty { segments.append(segment) }
    }
    return segments.joined(separator: separator)
}

@available(macOS 26.0, *)
private func transcribe(_ cmd: Command) async {
    guard let path = cmd.wavPath, !path.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          !path.utf8.contains(0) else { return speechFallback(cmd.id, "invalid_wav_path") }
    let url = URL(fileURLWithPath: path)
    guard (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else {
        return speechFallback(cmd.id, "invalid_wav_path")
    }
    guard SpeechTranscriber.isAvailable else {
        return speechFallback(cmd.id, "apple_speech_unavailable")
    }

    let requested: Locale
    switch cmd.locale?.replacingOccurrences(of: "_", with: "-").lowercased() {
    case "en", "en-us": requested = Locale(identifier: "en-US")
    default: requested = Locale(identifier: "zh-CN")
    }
    // Normalize script and region aliases without mistaking another dialect for an installed model.
    guard let loc = await SpeechTranscriber.supportedLocale(equivalentTo: requested),
          await SpeechTranscriber.installedLocales.contains(where: {
              $0.language.maximalIdentifier == loc.language.maximalIdentifier
          }) else { return speechFallback(cmd.id, "locale_not_installed") }

    do {
        let file = try AVAudioFile(forReading: url)
        let transcriber = SpeechTranscriber(locale: loc, preset: .transcription)
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let separator = loc.language.languageCode == .chinese ? "" : " "
        async let text = finalText(from: transcriber, separator: separator)
        do {
            if let last = try await analyzer.analyzeSequence(from: file) {
                try await analyzer.finalizeAndFinish(through: last)
            } else {
                await analyzer.cancelAndFinishNow()
            }
        } catch {
            await analyzer.cancelAndFinishNow()
            throw error
        }
        emit(["id": cmd.id, "ok": true, "text": try await text,
              "locale": loc.identifier, "engine": "apple-speech"])
    } catch {
        speechFallback(cmd.id, error.localizedDescription)
    }
}
#endif

private final class EscapeMonitor {
    private var tap: CFMachPort?
    private var lastEscape: CGEventTimestamp?
    private let lock = NSLock()
    private var enabled = false
    private var lastPoint: CGPoint?
    private var lastTakeover: CGEventTimestamp?

    func watchTakeover(_ value: Bool) {
        if value { startIfNeeded() }
        let position = value ? try? cursor() : nil
        lock.lock()
        enabled = value
        lastPoint = position
        lock.unlock()
    }

    private func takeover(_ type: CGEventType, _ event: CGEvent) -> JSON? {
        lock.lock()
        defer { lock.unlock() }
        guard enabled, event.getIntegerValueField(.eventSourceUnixProcessID) == 0 ||
                event.getIntegerValueField(.eventSourceStateID) == CGEventSourceStateID.hidSystemState.rawValue
        else { return nil }
        var message: JSON = ["event": "user_takeover"]
        if type == .keyDown {
            message["kind"] = "keyboard"
        } else {
            let point = event.location, previous = lastPoint
            lastPoint = point
            if type == .mouseMoved {
                guard let previous, hypot(point.x - previous.x, point.y - previous.y) > 18 else { return nil }
            }
            message["kind"] = "mouse"
            message["x"] = point.x
            message["y"] = point.y
        }
        let now = event.timestamp
        if let lastTakeover, now >= lastTakeover, now - lastTakeover < 400_000_000 { return nil }
        lastTakeover = now
        return message
    }

    private func receive(_ type: CGEventType, _ event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
            return
        }
        guard event.getIntegerValueField(.eventSourceUserData) != eventTag else { return }
        guard type == .keyDown, event.getIntegerValueField(.keyboardEventKeycode) == 53 else {
            if let message = takeover(type, event) { emit(message) }
            return
        }
        guard event.getIntegerValueField(.keyboardEventAutorepeat) == 0 else { return }
        let now = event.timestamp
        if let previous = lastEscape, now >= previous, now - previous <= 1_000_000_000 {
            lastEscape = nil
            input.cancel()
            emit(["event": "interrupt", "kind": "escape", "reason": "double_esc"])
        } else {
            lastEscape = now
        }
    }

    func startIfNeeded() {
        guard tap == nil, AXIsProcessTrusted() else { return }
        let types: [CGEventType] = [.keyDown, .mouseMoved, .leftMouseDown, .rightMouseDown,
                                    .otherMouseDown, .scrollWheel]
        let mask = types.reduce(CGEventMask(0)) { $0 | (1 << $1.rawValue) }
        tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap,
                                options: .listenOnly, eventsOfInterest: mask,
                                callback: { _, type, event, context in
            if let context {
                Unmanaged<EscapeMonitor>.fromOpaque(context).takeUnretainedValue().receive(type, event)
            }
            return Unmanaged.passUnretained(event)
        }, userInfo: Unmanaged.passUnretained(self).toOpaque())
        guard tap != nil else { return }
        Thread.detachNewThread { [self] in
            guard let tap, let source = CFMachPortCreateRunLoopSource(nil, tap, 0) else { return }
            CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
            CGEvent.tapEnable(tap: tap, enable: true)
            CFRunLoopRun()
        }
    }
}

private let monitor = EscapeMonitor()

// Keep reading stdin during long actions. A cancel takes effect on receipt,
// while its acknowledgement stays in command order on the serial queue.
private let commands = DispatchQueue(label: "app.fishai.native.commands", autoreleaseFrequency: .workItem)
private let decoder = JSONDecoder()

private func submit(_ line: String) {
    let data = Data(line.utf8)
    guard let cmd = try? decoder.decode(Command.self, from: data) else {
        let object = try? JSONSerialization.jsonObject(with: data) as? JSON
        let id = object?["id"] as? String ?? ""
        let op = object?["op"] as? String
        if op == "transcribe" || op == "ax_press" || op == "ax_set_value" {
            commands.async { speechFallback(id, "invalidCommand") }
        } else {
            commands.async { emit(["id": id, "ok": false, "error": "invalidCommand"]) }
        }
        return
    }
    switch cmd.op {
    case "transcribe":
        #if canImport(Speech) && !FISH_LEGACY_SPEECH_SDK
        if #available(macOS 26.0, *) {
            pending.enter()
            Task.detached(priority: .userInitiated) {
                defer { pending.leave() }
                await transcribe(cmd)
            }
            return
        }
        #endif
        commands.async { speechFallback(cmd.id, "apple_speech_unavailable") }
        return
    case "cancel_all":
        input.cancel()
        commands.async { emit(["id": cmd.id, "ok": true]) }
        return
    default: break
    }
    let submitted = input.currentGeneration()
    commands.async {
        do {
            var reply: JSON
            switch cmd.op {
            case "screen_watch_start": reply = try screens.start(cmd)
            case "screen_watch_stop":
                screens.stop()
                reply = [:]
            case "screen_grab": reply = try screens.grab(cmd)
            case "screen_wait_settle":
                screens.waitForSettle(cmd)
                return
            case "ax_tree": reply = try accessibility.tree(cmd)
            case "ax_press", "ax_set_value": reply = try accessibility.act(cmd)
            case "takeover_watch":
                guard let enabled = cmd.enabled else { throw Failure.invalidArguments }
                monitor.watchTakeover(enabled)
                reply = [:]
            default: reply = try input.execute(cmd, submitted: submitted)
            }
            reply["id"] = cmd.id
            reply["ok"] = true
            emit(reply)
        } catch {
            let reason = (error as? Failure)?.rawValue ?? "invalidCommand"
            var reply: JSON = ["id": cmd.id, "ok": false, "error": reason]
            if cmd.op == "ax_press" || cmd.op == "ax_set_value" { reply["fallback"] = true }
            emit(reply)
        }
    }
}

// Dispatch signal sources keep all CoreGraphics and locking work out of POSIX handlers.
signal(SIGPIPE, SIG_IGN)
private let signals = [SIGINT, SIGTERM].map { number in
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .global(qos: .userInteractive))
    source.setEventHandler { input.shutdown() }
    source.resume()
    return source
}
monitor.startIfNeeded()
// AppKit and ScreenCaptureKit can schedule work on the main run loop.
Thread.detachNewThread {
    while let line = readLine() {
        autoreleasepool { submit(line) }
    }
    commands.sync {}
    // Release held input before draining piped speech and settle requests.
    input.cancel()
    pending.wait()
    commands.sync { screens.stop() }
    input.shutdown()
}
RunLoop.main.add(Port(), forMode: .default)
RunLoop.main.run()
