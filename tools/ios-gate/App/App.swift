import SwiftUI

// XCUITest needs an app to belong to; the test itself drives Safari and the Home Screen.
@main struct GateApp: App {
    var body: some Scene { WindowGroup { Text("Gate") } }
}
