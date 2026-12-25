// Safari's engine out of sight, doing what `browsers.ts` tells it. Questions come in on file 3 and answers go out on
// file 4, in JSON with a nought after each, as Chrome has them.
// catchlight-check <seconds to wait for each answer> <an empty folder of its own>
import AppKit
import WebKit

struct Question: Decodable { let id: Int; let method: String; let page: Int?; let w, h: Double?; let at, first, code: String? }

let limit = CommandLine.arguments[1]
let questions = FileHandle(fileDescriptor: 3), answers = FileHandle(fileDescriptor: 4)

/// What came of it: a `result`, an `error` as Chrome has it when this program couldn't do it, or `lost` when the page has gone.
func answer(_ id: Int, _ what: [String: Any]) {
  var line = try! JSONSerialization.data(withJSONObject: what.merging(["id": id]) { $1 })
  line.append(0)
  answers.write(line)
}
let done = ["result": NSNull()]

func leave(_ why: String) -> Never {
  FileHandle.standardError.write(Data("error: \(why)\n".utf8))
  _exit(1)
}

/// One page, in a window of its own that stands far off any display.
@MainActor final class Page: NSObject, WKNavigationDelegate {
  let web: WKWebView, window: NSWindow
  var waiting: Set<Int> = [], opened = false, over: String?

  init(_ q: Question, _ inside: WKContentRuleList) {
    let size = NSSize(width: q.w!, height: q.h!)
    let conf = WKWebViewConfiguration()
    conf.websiteDataStore = .nonPersistent()
    conf.preferences.isFraudulentWebsiteWarningEnabled = false  // it would ask about addresses outside this Mac
    conf.userContentController.add(inside)
    conf.userContentController.addUserScript(WKUserScript(source: q.first!, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: conf)
    // A picture has as many pixels as the page is wide, whatever this display has
    web.setValue(1, forKey: "overrideDeviceScaleFactor")
    // A window nobody can see would otherwise stop drawing
    web.setValue(false, forKey: "windowOcclusionDetectionEnabled")
    window = NSWindow(contentRect: NSRect(origin: NSPoint(x: -20000, y: 0), size: size), styleMask: .borderless, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.animationBehavior = .none  // out here an animation never ends, and once 64 windows have come and gone no page opens any more
    window.contentView = web
    window.orderBack(nil)
    super.init()
    web.navigationDelegate = self
  }

  func asked(_ q: Question) {
    if let over { return answer(q.id, ["lost": over]) }
    waiting.insert(q.id)
    DispatchQueue.main.asyncAfter(deadline: .now() + Double(limit)!) { [weak self] in
      if let self, waiting.contains(q.id) { end("no answer in \(limit) s") }
    }
    switch q.method {
    case "open": web.load(URLRequest(url: URL(string: q.at!)!))
    case "size":
      window.setContentSize(NSSize(width: q.w!, height: q.h!))
      give(q.id, done)
    case "run": run(q)
    default: picture(q)
    }
  }

  func give(_ id: Int, _ what: [String: Any]) { if waiting.remove(id) != nil { answer(id, what) } }

  func run(_ q: Question) {
    web.callAsyncJavaScript(q.code!, arguments: [:], in: nil, in: .page) { [self] result in
      switch result {
      case .success(let value): give(q.id, ["result": value])
      case .failure(let error):
        if let threw = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] {
          give(q.id, ["result": String(decoding: try! JSONSerialization.data(withJSONObject: ["threw": threw]), as: UTF8.self)])
        } else if (error as? WKError)?.code == .javaScriptResultTypeIsUnsupported {
          end("the page crashed")  // all that is run here returns text, so this is what comes back when there is nobody to answer
        } else {
          give(q.id, ["error": ["message": error.localizedDescription]])
        }
      }
    }
  }

  /// While other pages are at work, the engine now and then draws a shape with its neighbour's lines, and the next picture is right
  /// again. So one is only believed once the next is the same. A page that never stands still gets its last when time is up.
  func picture(_ q: Question, after last: Data? = nil, until end: Date = Date() + 2) {
    web.takeSnapshot(with: nil) { [self] image, error in
      let drawn = image?.tiffRepresentation
      if let drawn, drawn != last, Date() < end { return picture(q, after: drawn, until: end) }
      let png = drawn.flatMap(NSBitmapImageRep.init(data:))?.representation(using: .png, properties: [:])
      give(q.id, png.map { ["result": $0.base64EncodedString()] } ?? ["error": ["message": error?.localizedDescription ?? "it came out empty"]])
    }
  }

  /// A busy page would go on for ever after its window had closed, so the program that runs it has to go.
  func end(_ why: String) {
    over = over ?? why
    if let pid = web.value(forKey: "_webProcessIdentifier") as? pid_t, pid > 0 { kill(pid, SIGKILL) }
    for id in waiting { give(id, ["lost": why]) }
  }

  func close() {
    end("the page was closed")
    window.close()
  }

  func webViewWebContentProcessDidTerminate(_ web: WKWebView) { end("the page crashed") }

  // Another page has taken the place of the one before, where nothing that was being run will ever answer
  func webView(_ web: WKWebView, didCommit navigation: WKNavigation!) {
    opened = true
    for id in waiting { give(id, done) }
  }

  func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if !opened { for id in waiting { give(id, ["result": error.localizedDescription]) } }
  }
}

@MainActor enum Browser {
  static var pages: [Int: Page] = [:], inside: WKContentRuleList!

  static func hear(_ q: Question) {
    guard let n = q.page else { return answer(q.id, done) }  // only asking whether this is there
    if q.method == "close" {
      pages.removeValue(forKey: n)?.close()
      return answer(q.id, done)
    }
    if q.method == "open" { pages[n] = Page(q, inside) }
    if let page = pages[n] { page.asked(q) } else { answer(q.id, ["lost": "the page was closed"]) }
  }
}

// Apple doesn't promise to keep these. Without them nothing could be opened, and that must not look like a fault in the app.
for name in ["_setOverrideDeviceScaleFactor:", "_setWindowOcclusionDetectionEnabled:", "_webProcessIdentifier"] where !WKWebView.instancesRespond(to: Selector(name)) {
  leave("WKWebView has no \(name) on this macOS")
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

Task { @MainActor in
  // Everything is blocked, and then what is on this Mac is let through. A rule can't hold "or", so there is one for each.
  let here = ["^http://127\\\\.0\\\\.0\\\\.1:", "^data:", "^blob:", "^about:"].map { #"{"trigger":{"url-filter":"\#($0)"},"action":{"type":"ignore-previous-rules"}}"# }
  let rules = "[" + ([#"{"trigger":{"url-filter":".*"},"action":{"type":"block"}}"#] + here).joined(separator: ",") + "]"
  do {
    let store = WKContentRuleListStore(url: URL(fileURLWithPath: CommandLine.arguments[2]))!
    Browser.inside = try await store.compileContentRuleList(forIdentifier: "inside", encodedContentRuleList: rules)!
  } catch {
    leave("nothing keeps its pages off the internet: \(error.localizedDescription)")
  }

  Thread.detachNewThread {
    var heard = Data()
    while true {
      let more = questions.availableData
      if more.isEmpty { _exit(0) }  // the check has ended, however it did, and every page goes with this program
      heard.append(more)
      while let end = heard.firstIndex(of: 0) {
        let question = try! JSONDecoder().decode(Question.self, from: heard[heard.startIndex..<end])
        heard = Data(heard[(end + 1)...])
        DispatchQueue.main.async { Browser.hear(question) }
      }
    }
  }
}
app.run()
