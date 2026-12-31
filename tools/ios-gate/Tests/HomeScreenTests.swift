import UIKit
import XCTest

/// Installs pages with Safari's "Add to Home Screen" and looks at the bottom of the screen.
final class HomeScreenTests: XCTestCase {
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let origin = ProcessInfo.processInfo.environment["GATE_ORIGIN"]!
    let out = URL(fileURLWithPath: ProcessInfo.processInfo.environment["GATE_OUT"]!)

    override func setUp() { continueAfterFailure = false }

    func testHostReachesTheBottom() throws {
        install("/?review=demo", name: "Construct")
        launch("Construct")
        // The dots of the canvas show in the left fifth at any height once the Host has loaded.
        for _ in 0..<30 {
            sleep(2)
            if hasPattern(shot("host"), from: 500, to: 300) { break }
            // The installed app starts with the list of reviews; this is its only row.
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.29)).tap()
        }
        sleep(2)
        let image = shot("host")
        XCTAssertTrue(hasPattern(image, from: 500, to: 300), "the Host did not load")
        XCTAssertTrue(hasPattern(image, from: 50, to: 22), "the bottom of the screen is blank")
        // The page must stay in place: a taller document could scroll.
        let from = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.11))
        // Slow, with a hold: a busy Simulator draws too few frames of a quick drag to measure it.
        from.press(
            forDuration: 0.05, thenDragTo: springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.02)),
            withVelocity: .slow, thenHoldForDuration: 1)
        sleep(1)
        XCTAssertTrue(hasPattern(shot("host-dragged"), from: 50, to: 22), "a drag uncovers a blank strip")
        XCTAssertTrue(isPlainStatusBar(shot("host-dragged")), "content or a blur shows in the status bar")
        // The status bar follows the appearance of the Host while it runs.
        springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.914, dy: 0.11)).tap()
        var dark = false
        for _ in 0..<6 where !dark {
            sleep(3)
            // "Dark" in the menu. A slow Simulator can still be opening it; then this selects a frame.
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.65, dy: 0.237)).tap()
            sleep(3)
            dark = isPlainStatusBar(shot("host-appearance"), dark: true)
        }
        XCTAssertTrue(dark, "the status bar did not follow the appearance")
        // Leaving the app sends what it measured; gate.py reads it.
        XCUIDevice.shared.press(.home)
        sleep(4)
    }

    // MARK: Safari

    func install(_ path: String, name: String) {
        // A new Simulator is slow, and Safari can drop the first page behind its start page.
        var loaded = false
        for _ in 0..<4 where !loaded {
            safari.terminate()
            safari.launch()
            safari.open(URL(string: origin + path)!)
            loaded = safari.webViews.firstMatch.staticTexts.firstMatch.waitForExistence(timeout: 40)
        }
        expect(loaded, "the page \(path)")
        sleep(3)
        for label in ["Continue", "Not Now", "Close"] where safari.buttons[label].exists { safari.buttons[label].tap() }
        _ = shot("safari-\(name)")
        if !tap(safari, ["Share", "ShareButton"], wait: 3) {
            expect(tap(safari, ["More", "MoreMenuButton", "Page Menu", "More options"], wait: 3), "menu of Safari")
            expect(tap(safari, ["Share", "ShareButton", "Share…"], wait: 4), "Share")
        }
        var added = tap(safari, ["Add to Home Screen"], wait: 4)
        if !added { _ = tap(safari, ["View More"], wait: 2) }
        for _ in 0..<5 where !added {
            safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85))
                .press(forDuration: 0.05, thenDragTo: safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)))
            added = tap(safari, ["Add to Home Screen"], wait: 2)
        }
        expect(added, "Add to Home Screen")
        _ = shot("add-\(name)")
        let add = safari.buttons.matching(NSPredicate(format: "label == %@", "Add")).firstMatch
        let ready = expectation(for: NSPredicate(format: "exists == true AND enabled == true"), evaluatedWith: add)
        expect(XCTWaiter().wait(for: [ready], timeout: 40) == .completed, "Add")
        add.tap()
        sleep(4)
    }

    func launch(_ name: String) {
        XCUIDevice.shared.press(.home)
        sleep(2)
        let icons = springboard.icons.matching(identifier: name)
        for _ in 0..<5 {
            // The App Library and hidden pages hold copies without a place on the screen.
            for icon in icons.allElementsBoundByIndex where icon.frame.width > 0 && icon.frame.minX >= 0 && icon.isHittable {
                icon.tap()
                return
            }
            springboard.swipeLeft()
            sleep(1)
        }
        expect(false, "icon \(name)")
    }

    func tap(_ app: XCUIApplication, _ labels: [String], wait: TimeInterval) -> Bool {
        let match = NSPredicate(format: "label IN %@ OR identifier IN %@", labels, labels)
        let types: [XCUIElement.ElementType] = [.button, .cell, .menuItem, .staticText, .any]
        let end = Date().addingTimeInterval(wait)
        repeat {
            for type in types {
                let found = app.descendants(matching: type).matching(match).firstMatch
                if found.exists && found.isHittable {
                    found.tap()
                    return true
                }
            }
            usleep(300_000)
        } while Date() < end
        return false
    }

    func expect(_ condition: Bool, _ what: String) {
        if condition { return }
        _ = shot("failed")
        let tree = safari.debugDescription + "\n" + springboard.debugDescription
        try? tree.write(to: out.appendingPathComponent("tree.log"), atomically: true, encoding: .utf8)
        XCTFail("not found: \(what)")
    }

    // MARK: Pixels

    func shot(_ name: String) -> CGImage {
        let shot = XCUIScreen.main.screenshot()
        try? shot.pngRepresentation.write(to: out.appendingPathComponent("screenshots/\(name).png"))
        return shot.image.cgImage!
    }

    /// RGBA rows of the lowest `points` of the screen.
    func strip(_ image: CGImage, points: Int) -> (bytes: [UInt8], width: Int, height: Int) {
        let height = points * Int(UIScreen.main.scale)
        let part = image.cropping(to: CGRect(x: 0, y: image.height - height, width: image.width, height: height))!
        var bytes = [UInt8](repeating: 0, count: part.width * height * 4)
        bytes.withUnsafeMutableBytes { buffer in
            let context = CGContext(
                data: buffer.baseAddress, width: part.width, height: height, bitsPerComponent: 8,
                bytesPerRow: part.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            context.draw(part, in: CGRect(x: 0, y: 0, width: part.width, height: height))
        }
        return (bytes, part.width, height)
    }

    /// Left of the clock, from the top of the screen into the page: one colour, of the wanted appearance,
    /// where a frame was dragged through.
    func isPlainStatusBar(_ image: CGImage, dark: Bool = false) -> Bool {
        let scale = Int(UIScreen.main.scale)
        let part = strip(image, points: image.height / scale)
        var low = [255, 255, 255], high = [0, 0, 0]
        for y in (4 * scale)..<(62 * scale) {
            for x in (part.width / 50)..<(part.width / 8) {
                for c in 0..<3 {
                    let value = Int(part.bytes[(y * part.width + x) * 4 + c])
                    low[c] = min(low[c], value)
                    high[c] = max(high[c], value)
                }
            }
        }
        print("STATUS low=\(low) high=\(high)")
        return (0..<3).allSatisfy { high[$0] - low[$0] <= 4 && (high[$0] < 128) == dark }
    }

    /// Whether a band, given in points above the bottom of the screen, shows more than one colour.
    /// It looks at the left only, away from the round corner and the home indicator.
    func hasPattern(_ image: CGImage, from: Int, to: Int) -> Bool {
        let part = strip(image, points: from)
        let scale = Int(UIScreen.main.scale)
        var low = 255, high = 0
        for y in 0..<(from - to) * scale {
            for x in (part.width / 12)..<(part.width / 4) {
                let value = Int(part.bytes[(y * part.width + x) * 4 + 1])
                low = min(low, value)
                high = max(high, value)
            }
        }
        print("BAND \(from)-\(to) low=\(low) high=\(high)")
        return high - low > 6
    }
}
