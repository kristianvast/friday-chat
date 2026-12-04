"use strict";

const fs = require("fs");
const path = require("path");
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");

const INTENT_FILE_NAME = "FridayAppIntents.swift";

const INTENT_SWIFT_SOURCE = `import AppIntents
import Foundation
import Security
import UIKit

private enum FridayIntentShared {
  static var appGroupId: String {
    let bundleId = Bundle.main.bundleIdentifier ?? "com.kristianvastveit.friday"
    return "group.\\(bundleId)"
  }

  static var sharedDefaults: UserDefaults? {
    UserDefaults(suiteName: appGroupId)
  }

  static var contextURL: URL {
    #if DEBUG
    if let raw = UserDefaults.standard.string(forKey: "contextURL") ?? sharedDefaults?.string(forKey: "contextURL"),
       let url = URL(string: raw) {
      return url
    }
    #endif
    if let raw = sharedDefaults?.string(forKey: "contextURL"), let url = URL(string: raw) {
      return url
    }
    return URL(string: "https://context.friday.vastveit.dev")!
  }

  static func writePendingAction(_ action: [String: String]) {
    sharedDefaults?.set(action, forKey: "friday.pendingIntentAction")
  }

  static func openURL(_ url: URL) {
    DispatchQueue.main.async {
      UIApplication.shared.open(url)
    }
  }

  static func resolveIdToken() async throws -> String {
    #if DEBUG
    if let token = UserDefaults.standard.string(forKey: "idToken") ?? sharedDefaults?.string(forKey: "idToken"),
       !token.isEmpty {
      return token
    }
    #endif
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Bundle.main.bundleIdentifier ?? "com.kristianvastveit.friday",
      kSecAttrAccount as String: "friday.cloud.refreshToken.shared",
      kSecReturnData as String: true,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess,
          let data = item as? Data,
          let refreshToken = String(data: data, encoding: .utf8),
          !refreshToken.isEmpty else {
      throw NSError(
        domain: "FridayIntents",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Sign in to Friday first."]
      )
    }
    let apiKey = "AIzaSyBOFFWj9kmKo8rGsPKNRG9eu3t_eOhTa54"
    var request = URLRequest(url: URL(string: "https://securetoken.googleapis.com/v1/token?key=\\(apiKey)")!)
    request.httpMethod = "POST"
    request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    var comps = URLComponents()
    comps.queryItems = [
      URLQueryItem(name: "grant_type", value: "refresh_token"),
      URLQueryItem(name: "refresh_token", value: refreshToken),
    ]
    request.httpBody = Data((comps.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B").utf8)
    let (replyData, response) = try await URLSession.shared.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200,
          let json = try JSONSerialization.jsonObject(with: replyData) as? [String: Any],
          let idToken = json["id_token"] as? String else {
      throw NSError(
        domain: "FridayIntents",
        code: 2,
        userInfo: [NSLocalizedDescriptionKey: "Your sign-in ended. Sign in again."]
      )
    }
    return idToken
  }
}

@available(iOS 16.0, *)
struct AskFridayIntent: AppIntent {
  static var title: LocalizedStringResource = "Ask Friday"
  static var description = IntentDescription("Opens Friday and asks her a question in a new chat.")
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Question", requestValueDialog: "What do you want to ask Friday?")
  var text: String

  @MainActor
  func perform() async throws -> some IntentResult {
    FridayIntentShared.writePendingAction(["type": "ask", "text": text])
    var link = URLComponents(string: "friday://ask")!
    link.queryItems = [URLQueryItem(name: "text", value: text)]
    if let url = link.url {
      FridayIntentShared.openURL(url)
    }
    return .result()
  }
}

@available(iOS 16.0, *)
struct TalkToFridayIntent: AppIntent {
  static var title: LocalizedStringResource = "Talk to Friday"
  static var description = IntentDescription("Opens Friday ready to talk.")
  static var openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    FridayIntentShared.writePendingAction(["type": "voice"])
    if let url = URL(string: "friday://voice") {
      FridayIntentShared.openURL(url)
    }
    return .result()
  }
}

@available(iOS 16.0, *)
struct RememberIntent: AppIntent {
  static var title: LocalizedStringResource = "Add to Friday's memory"
  static var description = IntentDescription("Saves a note to Friday's memory without opening the app.")

  @Parameter(title: "Note", requestValueDialog: "What should Friday remember?")
  var text: String

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let token = try await FridayIntentShared.resolveIdToken()
    var request = URLRequest(url: FridayIntentShared.contextURL.appendingPathComponent("v1/context/tool"))
    request.httpMethod = "POST"
    request.setValue("Bearer \\(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: [
      "name": "friday_remember",
      "arguments": ["text": text],
    ])
    let (_, response) = try await URLSession.shared.data(for: request)
    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
      throw NSError(
        domain: "FridayIntents",
        code: 3,
        userInfo: [NSLocalizedDescriptionKey: "Could not save note to Friday's memory."]
      )
    }
    return .result(dialog: "Saved. Friday will remember that.")
  }
}

@available(iOS 16.0, *)
struct FridayShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskFridayIntent(),
      phrases: ["Ask \\(.applicationName)", "Ask \\(.applicationName) a question"],
      shortTitle: "Ask Friday",
      systemImageName: "bubble.left"
    )
    AppShortcut(
      intent: TalkToFridayIntent(),
      phrases: ["Talk to \\(.applicationName)", "Start talking to \\(.applicationName)"],
      shortTitle: "Talk to Friday",
      systemImageName: "waveform"
    )
    AppShortcut(
      intent: RememberIntent(),
      phrases: ["Add to \\(.applicationName)'s memory", "Remember this with \\(.applicationName)"],
      shortTitle: "Add to memory",
      systemImageName: "brain"
    )
  }
}
`;

function withWriteIntentsSwift(config) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const projectName = cfg.modRequest.projectName || "Friday";
      const filePath = path.join(cfg.modRequest.platformProjectRoot, projectName, INTENT_FILE_NAME);
      fs.writeFileSync(filePath, INTENT_SWIFT_SOURCE, "utf8");
      return cfg;
    },
  ]);
}

function withAddIntentsToXcodeProject(config) {
  return withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    const projectName = cfg.modRequest.projectName || "Friday";
    const relPath = `${projectName}/${INTENT_FILE_NAME}`;
    const existing = Object.values(project.pbxFileReferenceSection() || {}).some(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        (entry.path === relPath ||
          entry.path === INTENT_FILE_NAME ||
          entry.name === INTENT_FILE_NAME),
    );
    if (!existing) {
      const mainGroupKey = project.findPBXGroupKey({ name: projectName });
      const firstTarget = project.getFirstTarget();
      if (mainGroupKey && firstTarget) {
        project.addSourceFile(relPath, { target: firstTarget.uuid }, mainGroupKey);
      }
    }
    return cfg;
  });
}

module.exports = function withFridayAppIntents(config) {
  return withAddIntentsToXcodeProject(withWriteIntentsSwift(config));
};
