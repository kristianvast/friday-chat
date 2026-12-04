import AVFoundation
import ExpoModulesCore
import Foundation
import Security

private enum FridaySharedStore {
  static var appGroupId: String {
    let bundleId = Bundle.main.bundleIdentifier ?? "com.kristianvastveit.friday"
    return "group.\(bundleId)"
  }

  static var sharedDefaults: UserDefaults? {
    UserDefaults(suiteName: appGroupId)
  }

  static let debugKeys = ["idToken", "gatewayURL", "contextURL"]

  static func launchArg(_ key: String) -> String? {
    #if DEBUG || targetEnvironment(simulator)
    if let direct = UserDefaults.standard.string(forKey: key), !direct.isEmpty {
      return direct
    }
    if debugKeys.contains(key), let shared = sharedDefaults?.string(forKey: key), !shared.isEmpty {
      return shared
    }
    return nil
    #else
    return nil
    #endif
  }

  static func mirrorDebugOverrides() {
    #if DEBUG || targetEnvironment(simulator)
    for key in debugKeys {
      if let value = UserDefaults.standard.string(forKey: key), !value.isEmpty {
        sharedDefaults?.set(value, forKey: key)
      }
    }
    #endif
  }

  private static var keychainQuery: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Bundle.main.bundleIdentifier ?? "com.kristianvastveit.friday",
      kSecAttrAccount as String: "friday.cloud.refreshToken.shared",
    ]
  }

  static func setSharedRefreshToken(_ token: String?) {
    SecItemDelete(keychainQuery as CFDictionary)
    guard let token, !token.isEmpty else { return }
    var query = keychainQuery
    query[kSecValueData as String] = Data(token.utf8)
    query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    SecItemAdd(query as CFDictionary, nil)
  }
}

private final class FridayVoiceAudio: @unchecked Sendable {
  var onMicrophone: @Sendable (Data, Float) -> Void = { _, _ in }
  var onOutputLevel: @Sendable (Float) -> Void = { _ in }
  var onPlaybackFinished: () -> Void = {}
  var onFailure: (String) -> Void = { _ in }

  private(set) var cancelsEcho = false
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let playbackFormat = AVAudioFormat(
    commonFormat: .pcmFormatFloat32,
    sampleRate: 24_000,
    channels: 1,
    interleaved: false
  )!
  private let sendFormat = AVAudioFormat(
    commonFormat: .pcmFormatInt16,
    sampleRate: 16_000,
    channels: 1,
    interleaved: true
  )!
  private var queued = 0
  private var generation = 0
  private var running = false
  private var configObserver: NSObjectProtocol?

  var isPlaying: Bool { queued > 0 }

  func start() throws {
    do {
      try engine.inputNode.setVoiceProcessingEnabled(true)
      cancelsEcho = true
    } catch {
      NSLog("friday-voice: echo cancelling unavailable: \(error.localizedDescription)")
    }
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playbackFormat)
    configObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange,
      object: engine,
      queue: .main
    ) { [weak self] _ in
      self?.restart()
    }
    try run()
  }

  private func restart() {
    guard running else { return }
    NSLog("friday-voice: audio configuration changed, restarting")
    halt()
    do {
      try run()
    } catch {
      onFailure(error.localizedDescription)
    }
  }

  private func halt() {
    running = false
    generation += 1
    queued = 0
    player.stop()
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    player.removeTap(onBus: 0)
  }

  private func run() throws {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0,
          AVAudioConverter(from: format, to: sendFormat) != nil else {
      throw NSError(
        domain: "FridayVoice",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Friday can't use the microphone right now."]
      )
    }
    let targetFormat = sendFormat
    var converter: AVAudioConverter?
    input.installTap(onBus: 0, bufferSize: 2048, format: nil) { [weak self] buffer, _ in
      guard let self, buffer.format.sampleRate > 0 else { return }
      if converter?.inputFormat != buffer.format {
        converter = AVAudioConverter(from: buffer.format, to: targetFormat)
        if buffer.format.channelCount > 1 { converter?.channelMap = [0] }
      }
      guard let converter else { return }
      let capacity = AVAudioFrameCount(
        Double(buffer.frameLength) * targetFormat.sampleRate / buffer.format.sampleRate
      ) + 64
      guard let converted = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return }
      var supplied = false
      converter.convert(to: converted, error: nil) { _, status in
        if supplied {
          status.pointee = .noDataNow
          return nil
        }
        supplied = true
        status.pointee = .haveData
        return buffer
      }
      let count = Int(converted.frameLength)
      guard count > 0, let samples = converted.int16ChannelData?[0] else { return }
      let pcm = Data(bytes: samples, count: count * 2)
      var energy: Float = 0
      for i in 0..<count {
        let value = Float(samples[i]) / 32768
        energy += value * value
      }
      self.onMicrophone(pcm, min(1, (energy / Float(count)).squareRoot() * 6))
    }
    player.installTap(onBus: 0, bufferSize: 1024, format: playbackFormat) { [weak self] buffer, _ in
      guard let self, let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
      let count = Int(buffer.frameLength)
      var energy: Float = 0
      for i in 0..<count { energy += samples[i] * samples[i] }
      self.onOutputLevel(min(1, (energy / Float(count)).squareRoot() * 5))
    }
    engine.prepare()
    try engine.start()
    player.play()
    running = true
  }

  func play(_ pcm: Data) {
    let count = pcm.count / 2
    guard running, count > 0,
          let buffer = AVAudioPCMBuffer(pcmFormat: playbackFormat, frameCapacity: AVAudioFrameCount(count)),
          let target = buffer.floatChannelData?[0] else { return }
    buffer.frameLength = AVAudioFrameCount(count)
    pcm.withUnsafeBytes { raw in
      let source = raw.bindMemory(to: Int16.self)
      for i in 0..<count {
        target[i] = Float(Int16(littleEndian: source[i])) / 32768
      }
    }
    queued += 1
    let scheduledIn = generation
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, scheduledIn == self.generation else { return }
        self.queued -= 1
        if self.queued == 0 { self.onPlaybackFinished() }
      }
    }
    if !player.isPlaying { player.play() }
  }

  func flush() {
    generation += 1
    queued = 0
    player.stop()
    if running { player.play() }
  }

  func stop() {
    if let configObserver { NotificationCenter.default.removeObserver(configObserver) }
    configObserver = nil
    guard running else { return }
    halt()
    if cancelsEcho {
      try? engine.inputNode.setVoiceProcessingEnabled(false)
    }
  }
}

private final class FridayLiveVoiceController: @unchecked Sendable {
  private let emit: (String, [String: Any]) -> Void
  private var audio: FridayVoiceAudio?
  private var socket: URLSessionWebSocketTask?
  private var urlSession: URLSession?
  private var receiveTask: Task<Void, Never>?
  private var observers: [NSObjectProtocol] = []
  private var ready = false
  private var muted = false
  private var ended = true
  private var heard = ""
  private var said = ""
  private var inputLevel: Float = 0
  private var outputLevel: Float = 0
  private var line = ""
  private var phase = "ended"
  private var lastLevelEmit: TimeInterval = 0

  init(emit: @escaping (String, [String: Any]) -> Void) {
    self.emit = emit
  }

  func start(
    wsUrl: String,
    idToken: String,
    voiceName: String,
    systemInstruction: String,
    toolsJson: String
  ) async {
    await MainActor.run {
      stopInternal(reason: nil, emitEnd: false)
      ended = false
      ready = false
      muted = false
      heard = ""
      said = ""
      line = ""
      inputLevel = 0
      outputLevel = 0
      phase = "connecting"
      emitState()
    }

    let granted = await AVAudioApplication.requestRecordPermission()
    if !granted {
      await MainActor.run {
        stopInternal(
          reason: "Friday needs the microphone. Turn it on in Settings, then try again.",
          emitEnd: true
        )
      }
      return
    }

    do {
      try await MainActor.run {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
          .playAndRecord,
          mode: .voiceChat,
          options: [.defaultToSpeaker, .allowBluetoothHFP]
        )
        try session.setActive(true)
        watchSession(session)

        let voiceAudio = FridayVoiceAudio()
        voiceAudio.onMicrophone = { [weak self] pcm, level in
          DispatchQueue.main.async { self?.handleMicrophone(pcm, level) }
        }
        voiceAudio.onOutputLevel = { [weak self] level in
          DispatchQueue.main.async {
            guard let self, !self.ended else { return }
            self.outputLevel = max(level, self.outputLevel * 0.7)
            self.emitLevelIfDue()
          }
        }
        voiceAudio.onPlaybackFinished = { [weak self] in
          self?.updatePhase()
        }
        voiceAudio.onFailure = { [weak self] reason in
          self?.stopInternal(reason: reason, emitEnd: true)
        }
        try voiceAudio.start()
        self.audio = voiceAudio
      }
    } catch {
      await MainActor.run {
        stopInternal(reason: error.localizedDescription, emitEnd: true)
      }
      return
    }

    await MainActor.run {
      guard !ended, let url = URL(string: wsUrl) else { return }
      var request = URLRequest(url: url)
      request.setValue("Bearer \(idToken)", forHTTPHeaderField: "Authorization")
      let session = URLSession(configuration: .default)
      self.urlSession = session
      let ws = session.webSocketTask(with: request)
      ws.maximumMessageSize = 32 * 1024 * 1024
      self.socket = ws
      ws.resume()

      var tools: [[String: Any]] = [["googleSearch": [String: Any]()]]
      if let data = toolsJson.data(using: .utf8),
         let parsed = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
         !parsed.isEmpty {
        let nonBlocking = parsed.map { $0.merging(["behavior": "NON_BLOCKING"]) { $1 } }
        tools.append(["functionDeclarations": nonBlocking])
      }

      let setup: [String: Any] = [
        "model": "models/gemini-4-live",
        "generationConfig": [
          "responseModalities": ["AUDIO"],
          "speechConfig": [
            "voiceConfig": [
              "prebuiltVoiceConfig": ["voiceName": voiceName.isEmpty ? "Aoede" : voiceName]
            ]
          ],
          "thinkingConfig": ["thinkingLevel": "HIGH"],
        ],
        "systemInstruction": ["parts": [["text": systemInstruction]]],
        "tools": tools,
        "inputAudioTranscription": [String: Any](),
        "outputAudioTranscription": [String: Any](),
      ]
      sendJson(["setup": setup])

      receiveTask = Task { [weak self] in
        await self?.receiveLoop(ws)
      }
    }
  }

  func setMuted(_ next: Bool) {
    DispatchQueue.main.async {
      self.muted = next
      if next { self.inputLevel = 0 }
      self.emitState()
    }
  }

  func sendToolResponse(callId: String?, name: String, responseJson: String) {
    DispatchQueue.main.async {
      guard self.ready, !self.ended else { return }
      let parsed: Any = (responseJson.data(using: .utf8).flatMap {
        try? JSONSerialization.jsonObject(with: $0)
      }) ?? ["status": "ok"]
      var response: [String: Any] = ["name": name, "response": parsed]
      if let callId, !callId.isEmpty { response["id"] = callId }
      self.sendJson(["toolResponse": ["functionResponses": [response]]])
    }
  }

  func stop() {
    DispatchQueue.main.async {
      self.stopInternal(reason: nil, emitEnd: true)
    }
  }

  private func receiveLoop(_ ws: URLSessionWebSocketTask) async {
    do {
      while true {
        let message = try await ws.receive()
        let active = await MainActor.run { self.socket === ws && !self.ended }
        guard active else { return }
        switch message {
        case .data(let data):
          await MainActor.run { self.handleServerData(data) }
        case .string(let text):
          await MainActor.run { self.handleServerData(Data(text.utf8)) }
        @unknown default:
          break
        }
      }
    } catch {
      await MainActor.run {
        guard self.socket === ws, !self.ended else { return }
        let closeReason = ws.closeReason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        let status = (ws.response as? HTTPURLResponse)?.statusCode ?? 0
        let message = !closeReason.isEmpty
          ? closeReason
          : status == 429
            ? "You've used today's Friday Cloud allowance."
            : status == 403
              ? "Friday Cloud isn't open for your account yet."
              : "The conversation was cut off."
        self.stopInternal(reason: message, emitEnd: true)
      }
    }
  }

  private func handleServerData(_ data: Data) {
    guard let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    if message["setupComplete"] != nil { ready = true }

    if let calls = (message["toolCall"] as? [String: Any])?["functionCalls"] as? [[String: Any]] {
      for call in calls {
        let name = call["name"] as? String ?? ""
        let callId = call["id"] as? String ?? ""
        let args = call["args"] as? [String: Any] ?? [:]
        let argsData = (try? JSONSerialization.data(withJSONObject: args)) ?? Data("{}".utf8)
        let argsJson = String(data: argsData, encoding: .utf8) ?? "{}"
        emit("onVoiceToolCall", ["callId": callId, "name": name, "argsJson": argsJson])
      }
    }

    if let content = message["serverContent"] as? [String: Any] {
      if content["interrupted"] as? Bool == true {
        audio?.flush()
        commitTurn()
      }
      if let text = (content["inputTranscription"] as? [String: Any])?["text"] as? String {
        if !said.isEmpty { commitTurn() }
        heard += text
        line = heard.trimmingCharacters(in: .whitespacesAndNewlines)
      }
      if let text = (content["outputTranscription"] as? [String: Any])?["text"] as? String {
        said += text
        line = said.trimmingCharacters(in: .whitespacesAndNewlines)
      }
      for part in (content["modelTurn"] as? [String: Any])?["parts"] as? [[String: Any]] ?? [] {
        if let encoded = (part["inlineData"] as? [String: Any])?["data"] as? String,
           let pcm = Data(base64Encoded: encoded) {
          audio?.play(pcm)
        }
      }
      let status = content["interactionStatus"] as? String
      if (content["turnComplete"] as? Bool == true && status != "IN_PROGRESS") || status == "IDLE" {
        commitTurn()
      }
    }

    updatePhase()
  }

  private func handleMicrophone(_ pcm: Data, _ level: Float) {
    guard !ended else { return }
    inputLevel = muted ? 0 : max(level, inputLevel * 0.7)
    emitLevelIfDue()
    guard ready, !muted else { return }
    sendJson([
      "realtimeInput": [
        "audio": [
          "mimeType": "audio/pcm;rate=16000",
          "data": pcm.base64EncodedString(),
        ]
      ]
    ])
  }

  private func updatePhase() {
    guard !ended else { return }
    phase = !ready ? "connecting" : (audio?.isPlaying == true ? "speaking" : "listening")
    if phase != "speaking" { outputLevel = 0 }
    emitState()
  }

  private func commitTurn() {
    let userText = heard.trimmingCharacters(in: .whitespacesAndNewlines)
    let fridayText = said.trimmingCharacters(in: .whitespacesAndNewlines)
    var turns: [[String: String]] = []
    if !userText.isEmpty { turns.append(["role": "user", "text": userText]) }
    if !fridayText.isEmpty { turns.append(["role": "friday", "text": fridayText]) }
    heard = ""
    said = ""
    if !turns.isEmpty {
      emit("onVoiceTranscript", ["messages": turns])
    }
  }

  private func watchSession(_ session: AVAudioSession) {
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
        let began = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
        if began { self?.stopInternal(reason: nil, emitEnd: true) }
      }
    )
    observers.append(
      center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] note in
        let reason = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(AVAudioSession.RouteChangeReason.init)
        if reason == .oldDeviceUnavailable || reason == .newDeviceAvailable {
          self?.stopInternal(reason: nil, emitEnd: true)
        }
      }
    )
    observers.append(
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main) { [weak self] _ in
        self?.stopInternal(reason: nil, emitEnd: true)
      }
    )
  }

  private func stopInternal(reason: String?, emitEnd: Bool) {
    if ended && !emitEnd { return }
    commitTurn()
    ended = true
    ready = false
    phase = "ended"
    receiveTask?.cancel()
    receiveTask = nil
    socket?.cancel(with: .normalClosure, reason: nil)
    socket = nil
    urlSession?.invalidateAndCancel()
    urlSession = nil
    audio?.stop()
    audio = nil
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    inputLevel = 0
    outputLevel = 0
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    if emitEnd {
      var payload: [String: Any] = [
        "phase": "ended",
        "line": line,
        "inputLevel": 0,
        "outputLevel": 0,
        "muted": muted,
      ]
      if let reason { payload["error"] = reason }
      emit("onVoiceState", payload)
    }
  }

  private func emitState() {
    emit("onVoiceState", [
      "phase": phase,
      "line": line,
      "inputLevel": inputLevel,
      "outputLevel": outputLevel,
      "muted": muted,
    ])
  }

  private func emitLevelIfDue() {
    let now = Date().timeIntervalSinceReferenceDate
    guard now - lastLevelEmit >= 0.08 else { return }
    lastLevelEmit = now
    emitState()
  }

  private func sendJson(_ payload: [String: Any]) {
    guard let socket,
          let data = try? JSONSerialization.data(withJSONObject: payload),
          let text = String(data: data, encoding: .utf8) else { return }
    socket.send(.string(text)) { error in
      if let error { NSLog("friday-voice: send failed: \(error.localizedDescription)") }
    }
  }
}

public class FridayNativeModule: Module {
  private lazy var voiceController = FridayLiveVoiceController { [weak self] event, payload in
    self?.sendEvent(event, payload)
  }

  public func definition() -> ModuleDefinition {
    Name("FridayNative")

    Events("onVoiceState", "onVoiceToolCall", "onVoiceTranscript")

    Function("getLaunchArg") { (key: String) -> String? in
      FridaySharedStore.launchArg(key)
    }

    Function("mirrorDebugOverrides") {
      FridaySharedStore.mirrorDebugOverrides()
    }

    Function("setSharedRefreshToken") { (token: String?) in
      FridaySharedStore.setSharedRefreshToken(token)
    }

    Function("writeAppGroupValue") { (key: String, value: String?) in
      if let value {
        FridaySharedStore.sharedDefaults?.set(value, forKey: key)
      } else {
        FridaySharedStore.sharedDefaults?.removeObject(forKey: key)
      }
    }

    Function("readAppGroupValue") { (key: String) -> String? in
      FridaySharedStore.sharedDefaults?.string(forKey: key)
    }

    Function("takePendingIntentAction") { () -> [String: String]? in
      guard let defaults = FridaySharedStore.sharedDefaults,
            let raw = defaults.dictionary(forKey: "friday.pendingIntentAction") as? [String: String]
      else { return nil }
      defaults.removeObject(forKey: "friday.pendingIntentAction")
      return raw
    }

    AsyncFunction("startLiveVoice") {
      (wsUrl: String, idToken: String, voiceName: String, systemInstruction: String, toolsJson: String) async in
      await self.voiceController.start(
        wsUrl: wsUrl,
        idToken: idToken,
        voiceName: voiceName,
        systemInstruction: systemInstruction,
        toolsJson: toolsJson
      )
    }

    Function("stopLiveVoice") {
      self.voiceController.stop()
    }

    Function("setVoiceMuted") { (muted: Bool) in
      self.voiceController.setMuted(muted)
    }

    Function("sendVoiceToolResponse") { (callId: String?, name: String, responseJson: String) in
      self.voiceController.sendToolResponse(callId: callId, name: name, responseJson: responseJson)
    }
  }
}
