import Foundation

enum ActivityType: String {
    case feeding, sleep, diaper, pumping, tummyTime
}

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fatalError(message)
    }
}

final class TestSnapshotStore: WidgetSnapshotStoring, @unchecked Sendable {
    var bytesByBaby: [String: Data] = [:]
    var legacyBytes: Data?
    var orphaned = false
    var writes = 0
    var events: [String] = []

    func readSnapshot(for babyId: String) -> Data? {
        bytesByBaby[babyId]
    }

    func readLegacySnapshot() -> Data? {
        legacyBytes
    }

    func isCacheOrphaned() -> Bool {
        orphaned
    }

    func writeSnapshot(_ bytes: Data, for babyId: String) throws {
        bytesByBaby[babyId] = bytes
        writes += 1
        events.append("write")
    }
}

final class TestIdentityReader: WidgetSnapshotIdentityReading, @unchecked Sendable {
    var value: WidgetSnapshotIdentity?

    init(_ value: WidgetSnapshotIdentity?) {
        self.value = value
    }

    func currentIdentity() -> WidgetSnapshotIdentity? {
        value
    }
}

enum TestFetchFailure: Error, CaseIterable {
    case timeout
    case unauthorized
    case http
}

actor TestSnapshotFetcher: WidgetSnapshotFetching {
    var bytes: Data
    var failure: Error?
    var delayNanoseconds: UInt64
    var calls = 0
    var onFetch: (@Sendable () -> Void)?

    init(bytes: Data, failure: Error? = nil, delayNanoseconds: UInt64 = 0) {
        self.bytes = bytes
        self.failure = failure
        self.delayNanoseconds = delayNanoseconds
    }

    func fetchSnapshot(for identity: WidgetSnapshotIdentity) async throws -> Data {
        calls += 1
        onFetch?()
        if delayNanoseconds > 0 {
            try await Task.sleep(nanoseconds: delayNanoseconds)
        }
        if let failure { throw failure }
        return bytes
    }

    func callCount() -> Int { calls }

    func setOnFetch(_ callback: @escaping @Sendable () -> Void) {
        onFetch = callback
    }
}

struct TestPendingStopReader: WidgetSnapshotPendingStopReading {
    let types: Set<String>
    init(_ types: Set<String>) { self.types = types }
    func pendingStopActivityTypes(for babyId: String) -> Set<String> { types }
}

func changedFixture(_ data: Data, _ updates: [String: Any]) throws -> Data {
    var object = try JSONSerialization.jsonObject(with: data) as! [String: Any]
    for (key, value) in updates {
        object[key] = value
    }
    return try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
}

@main
enum WidgetSnapshotTests {
    static func main() async throws {
        guard CommandLine.arguments.count == 2 else {
            fatalError("expected the repository fixture directory")
        }
        let pausedTimerJSON = Data(#"{"type":"feeding","startTime":"2026-07-15T08:00:00.000Z","isPaused":true,"accumulatedSeconds":60,"pausedAt":"2026-07-15T08:01:00.000Z"}"#.utf8)
        let pausedTimer = try JSONDecoder().decode(ActiveTimerData.self, from: pausedTimerJSON)
        let encodedTimer = try JSONSerialization.jsonObject(with: JSONEncoder().encode(pausedTimer)) as! [String: Any]
        require(encodedTimer["pausedAt"] == nil, "unused pause timestamp must be ignored")
        require(pausedTimer.isPaused == true && pausedTimer.accumulatedSeconds == 60, "paused display must remain frozen")

        let fixtures = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let legacy = try Data(contentsOf: fixtures.appendingPathComponent("legacy.json"))
        let oldLegacy = try Data(contentsOf: fixtures.appendingPathComponent("legacy-old.json"))
        let versioned = try Data(contentsOf: fixtures.appendingPathComponent("versioned.json"))
        let weightOnly = try Data(contentsOf: fixtures.appendingPathComponent("versioned-weight-only.json"))
        let missingNapCount = try Data(
            contentsOf: fixtures.appendingPathComponent("versioned-missing-nap-count.json")
        )
        let missingMorningPending = try Data(
            contentsOf: fixtures.appendingPathComponent("versioned-missing-morning-pending.json")
        )
        let localStamped = try Data(contentsOf: fixtures.appendingPathComponent("local-stamped.json"))

        let realStart = parseWidgetSnapshotTimestamp("2026-08-08T10:00:00.000Z")!
        let serverTimer: [String: Any] = [
            "type": "pumping", "startTime": "2026-08-08T10:00:00.000Z", "timerInstanceId": "pumping-timer",
            "isRemote": false, "isPaused": false, "excludedPauseSeconds": 600,
        ]
        let pauseTotalSnapshot = try WidgetSnapshotDecoder.decodeNetwork(
            changedFixture(versioned, ["activeTimer": serverTimer, "activeTimers": [serverTimer]]),
            expectedBabyId: "baby-versioned"
        )
        let sleepTimer = try JSONDecoder().decode(ActiveTimerData.self, from: Data(
            #"{"type":"sleep","startTime":"2026-08-08T10:00:00.000Z","isRemote":false,"isPaused":false}"#.utf8
        ))
        require(
            pauseTotalSnapshot.getActiveTimer(for: .pumping)?.runningTimerAnchor
                == realStart.addingTimeInterval(600),
            "a running pumping tile must leave out the resumed pauses a stop leaves out"
        )
        require(
            sleepTimer.runningTimerAnchor == realStart,
            "a running sleep tile must keep counting from the real start"
        )
        require(
            pauseTotalSnapshot.getActiveTimer(for: .pumping)?.startTime == "2026-08-08T10:00:00.000Z",
            "the resumed-pause total must not shift the real start"
        )

        let legacyDecoded = try WidgetSnapshotDecoder.decodeCache(legacy)
        require(legacyDecoded.kind == .legacy, "legacy fixture lost its compatibility classification")
        require(legacyDecoded.data.activeTimers?.count == 1, "singular legacy timer was not normalized")
        require(legacyDecoded.data.activeTimer?.timerInstanceId == "legacy-timer", "legacy timer identity changed")

        let oldLegacyDecoded = try WidgetSnapshotDecoder.decodeCache(oldLegacy)
        require(
            oldLegacyDecoded.kind == .legacy
                && oldLegacyDecoded.data.activities.sleep.napCountToday == 0
                && oldLegacyDecoded.data.activities.sleep.morningConfirmationPending == false,
            "older legacy sleep defaults diverged between decoders"
        )

        let versionedDecoded = try WidgetSnapshotDecoder.decodeNetwork(versioned, expectedBabyId: "baby-versioned")
        require(versionedDecoded.schemaVersion == 1, "versioned fixture lost its schema version")
        require(versionedDecoded.activities.sleep.lastSleepEndedAt == "2026-08-08T09:45:00.000Z", "sleep anchor changed")
        let remoteTimer = ActiveTimerData(
            type: "sleep",
            startTime: "2026-08-08T09:30:00.000Z",
            timerInstanceId: "remote-timer",
            context: "Other Caregiver",
            isRemote: true,
            isPaused: false,
            accumulatedSeconds: nil,
            lockState: nil
        )
        for surface in WidgetTimerSurface.allCases {
            let controls = WidgetTimerControls(
                surface: surface,
                timer: remoteTimer,
                isAuthenticated: true
            )
            require(controls.canStop, "remote timer had no stop control on \(surface.rawValue)")
            require(!controls.canPause, "remote widget pause has no phone handler")
        }
        var ownTimer = remoteTimer
        let widgetViewSource = try String(contentsOfFile: "targets/widget/index.swift", encoding: .utf8)
        for (viewName, surface) in [
            ("SmallWidgetView", "small"), ("MediumWidgetView", "medium"),
            ("ActivityRowView", "large"), ("LockScreenCircularView", "lockScreenCircular"),
            ("LockScreenRectangularView", "lockScreenRectangular")
        ] {
            let view = widgetViewSource.components(separatedBy: "struct \(viewName):")[1]
                .components(separatedBy: "\nstruct ")[0]
            require(view.contains("surface: .\(surface),"), "\(viewName) uses the wrong control policy")
            require(view.contains("routedStopURL(for: activity, data:"),
                    "\(viewName) no longer routes remote stops with timer identity")
            if surface.hasPrefix("lockScreen") {
                require(view.contains("controls.stopsOnTap\n"),
                        "\(viewName) bypasses the own/remote tap policy")
                require(view.contains("? routedStopURL(for: activity, data:"),
                        "\(viewName) lost its remote stop destination")
            } else {
                require(view.contains("if controls.canStop {"),
                        "\(viewName) restored a remote read-only control branch")
                require(view.contains("Link(destination: routedStopURL("),
                        "\(viewName) stop policy is disconnected from its link")
            }
        }
        let largeView = widgetViewSource.components(separatedBy: "struct LargeWidgetView:")[1]
            .components(separatedBy: "\nstruct ")[0]
        require(largeView.contains("ActivityRowView("), "large widget no longer uses the verified activity row")
        ownTimer.isRemote = false
        for surface in [WidgetTimerSurface.lockScreenCircular, .lockScreenRectangular] {
            require(
                !WidgetTimerControls(surface: surface, timer: ownTimer, isAuthenticated: true).stopsOnTap,
                "own lock-screen timer must open the app on tap"
            )
            require(
                WidgetTimerControls(surface: surface, timer: remoteTimer, isAuthenticated: true).stopsOnTap,
                "remote lock-screen timer must retain its stop destination"
            )
        }
        require(
            versionedDecoded.activities.sleep.wakeWindowRequiresNewbornOptIn == true,
            "newborn wake-window requirement was not decoded"
        )
        require(
            !versionedDecoded.canPresentWakeWindow(newbornNapOptIn: false),
            "newborn wake window ignored the local opt-in gate"
        )
        require(
            versionedDecoded.canPresentWakeWindow(newbornNapOptIn: true),
            "newborn wake window stayed hidden after local opt-in"
        )

        let weightOnlyDecoded = try WidgetSnapshotDecoder.decodeNetwork(
            weightOnly,
            expectedBabyId: "baby-versioned"
        )
        require(
            weightOnlyDecoded.activities.growth.lastMeasurement?.weightKg == 7.125
                && weightOnlyDecoded.activities.growth.lastMeasurement?.heightCm == nil
                && weightOnlyDecoded.activities.growth.lastMeasurement?.headCircumferenceCm == nil,
            "weight-only growth measurement diverged between decoders"
        )

        for incompleteVersioned in [missingNapCount, missingMorningPending] {
            do {
                _ = try WidgetSnapshotDecoder.decodeNetwork(
                    incompleteVersioned,
                    expectedBabyId: "baby-versioned"
                )
                fatalError("versioned payload without required sleep summary fields was accepted")
            } catch WidgetSnapshotError.semanticFailure {
                // Expected.
            }
        }

        let selectionIdentity = WidgetSnapshotIdentity(
            accountId: "account-a",
            babyId: "baby-versioned",
            generation: "generation-1",
            timezone: "Europe/Belgrade"
        )
        let selectionStore = TestSnapshotStore()
        selectionStore.bytesByBaby["baby-versioned"] = versioned
        selectionStore.legacyBytes = legacy
        require(
            WidgetSnapshotSelector.snapshotBytes(
                identity: selectionIdentity,
                store: selectionStore
            ) == versioned,
            "credentialed loading did not select the per-baby snapshot"
        )
        require(
            WidgetSnapshotSelector.snapshotBytes(
                identity: nil,
                store: selectionStore
            ) == legacy,
            "credentialless loading did not select the app-written legacy cache"
        )

        let staleTimerSnapshot = try WidgetSnapshotDecoder.decodeCache(legacy).data
        require(
            staleTimerSnapshot.activeTimer?.type == "sleep",
            "legacy fixture did not carry a running sleep timer to strip"
        )
        let orphanedSnapshot = WidgetSnapshotSelector.credentiallessModel(
            staleTimerSnapshot,
            cacheOrphaned: true
        )
        require(
            orphanedSnapshot.activeTimer == nil && orphanedSnapshot.activeTimers == [],
            "orphaned credentialless cache kept an active timer that can tick forever after sign-out"
        )
        require(
            orphanedSnapshot.activities.sleep.isActive == false,
            "orphaned credentialless cache left sleep marked active after sign-out"
        )
        let liveAccountlessSnapshot = WidgetSnapshotSelector.credentiallessModel(
            staleTimerSnapshot,
            cacheOrphaned: false
        )
        require(
            liveAccountlessSnapshot.activeTimer?.type == "sleep",
            "live accountless cache stripped its running timer, breaking the accountless widget"
        )
        require(
            liveAccountlessSnapshot.activities.sleep.isActive == true,
            "live accountless cache dropped the running-sleep flag"
        )
        require(
            orphanedSnapshot.babyId == staleTimerSnapshot.babyId
                && orphanedSnapshot.babyName == staleTimerSnapshot.babyName,
            "sanitizer dropped identity fields while stripping timers"
        )

        var incoherent = try JSONSerialization.jsonObject(with: versioned) as! [String: Any]
        incoherent["activeTimer"] = [
            "type": "sleep",
            "startTime": "2026-08-08T10:00:00.000Z",
            "timerInstanceId": "stale-timer"
        ]
        let incoherentData = try JSONSerialization.data(withJSONObject: incoherent)
        do {
            _ = try WidgetSnapshotDecoder.decodeNetwork(incoherentData, expectedBabyId: "baby-versioned")
            fatalError("timer-incoherent versioned payload was accepted")
        } catch WidgetSnapshotError.semanticFailure {
            // Expected.
        }

        let identity = TestIdentityReader(WidgetSnapshotIdentity(
            accountId: "account-a",
            babyId: "baby-versioned",
            generation: "generation-1",
            timezone: "Europe/Belgrade"
        ))
        let store = TestSnapshotStore()
        store.bytesByBaby["baby-versioned"] = legacy
        let fetcher = TestSnapshotFetcher(bytes: versioned)
        let coordinator = WidgetSnapshotCoordinator(
            store: store,
            identityReader: identity,
            fetcher: fetcher,
            reload: { store.events.append("reload") }
        )

        let installed = await coordinator.refresh(for: "baby-versioned")
        require(installed?.babyId == "baby-versioned", "complete snapshot was not installed")
        require(store.bytesByBaby["baby-versioned"] == versioned, "coordinator did not store response bytes")
        require(store.events == ["write", "reload"], "cache must be written before WidgetKit reload")

        let localPrediction = try changedFixture(versioned, [
            "sleepPrediction": [
                "state": "nextNap",
                "predictedAt": "2026-08-08T12:15:00.000Z"
            ]
        ])
        let predictionStore = TestSnapshotStore()
        predictionStore.bytesByBaby["baby-versioned"] = localPrediction
        let predictionCoordinator = WidgetSnapshotCoordinator(
            store: predictionStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: versioned),
            reload: { predictionStore.events.append("reload") }
        )
        let predictionSnapshot = await predictionCoordinator.refresh(for: "baby-versioned")
        require(
            predictionSnapshot?.sleepPrediction == WidgetSleepPrediction(
                state: .nextNap,
                predictedAt: "2026-08-08T12:15:00.000Z"
            ),
            "server refresh replaced the App Group-local sleep prediction cache"
        )
        let passedNap = WidgetSleepPrediction(
            state: .nextNap,
            predictedAt: "2026-08-08T12:15:00.000Z"
        )
        require(
            widgetSleepPredictionDisplay(
                passedNap,
                now: Date(timeIntervalSince1970: 1_786_198_260)
            ) == .overdue(
                at: Date(timeIntervalSince1970: 1_786_191_300),
                isBedtime: false
            ),
            "a passed sleep prediction did not keep its predicted time"
        )
        require(
            widgetSleepPredictionDisplay(
                passedNap,
                now: Date(timeIntervalSince1970: 1_786_190_400)
            ) == .upcoming(
                at: Date(timeIntervalSince1970: 1_786_191_300),
                isBedtime: false
            ),
            "an upcoming sleep prediction was not reported as upcoming"
        )
        require(
            widgetSleepPredictionDisplay(
                passedNap,
                now: Date(timeIntervalSince1970: 1_786_209_360)
            ) == nil,
            "a sleep prediction more than five hours past still rendered"
        )

        let nighttime = WidgetSleepPrediction(
            state: .nighttime,
            validUntil: "2026-08-09T00:57:00.000Z"
        )
        require(
            widgetSleepPredictionDisplay(
                nighttime,
                now: Date(timeIntervalSince1970: 1_786_233_420)
            ) == .nighttime,
            "nighttime did not render before its morning threshold"
        )
        require(
            widgetSleepPredictionDisplay(
                nighttime,
                now: Date(timeIntervalSince1970: 1_786_237_080)
            ) == nil,
            "nighttime still rendered after its morning threshold"
        )

        let providerStore = TestSnapshotStore()
        providerStore.bytesByBaby["baby-versioned"] = legacy
        let providerCoordinator = WidgetSnapshotCoordinator(
            store: providerStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: versioned),
            reload: { providerStore.events.append("reload") }
        )
        _ = await providerCoordinator.refresh(
            for: "baby-versioned",
            reloadTimelines: false
        )
        require(
            providerStore.events == ["write"],
            "provider-driven refresh recursively reloaded Widget timelines"
        )

        _ = await coordinator.refresh(for: "baby-versioned")
        require(store.writes == 1, "equivalent refresh rewrote an unchanged snapshot")

        let metadataOnly = try changedFixture(versioned, [
            "serverAsOf": "2026-08-08T11:05:00.000Z",
            "updatedAt": "2026-08-08T11:05:00.000Z"
        ])
        let metadataStore = TestSnapshotStore()
        metadataStore.bytesByBaby["baby-versioned"] = versioned
        let metadataCoordinator = WidgetSnapshotCoordinator(
            store: metadataStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: metadataOnly),
            reload: { metadataStore.events.append("reload") }
        )
        _ = await metadataCoordinator.refresh(for: "baby-versioned")
        require(
            metadataStore.bytesByBaby["baby-versioned"] == metadataOnly,
            "metadata-only refresh did not advance cache freshness"
        )
        require(
            metadataStore.events == ["write"],
            "metadata-only refresh recursively reloaded an equivalent Widget timeline"
        )

        let coalescingStore = TestSnapshotStore()
        coalescingStore.bytesByBaby["baby-versioned"] = legacy
        let coalescingFetcher = TestSnapshotFetcher(bytes: versioned, delayNanoseconds: 50_000_000)
        let coalescingCoordinator = WidgetSnapshotCoordinator(
            store: coalescingStore,
            identityReader: identity,
            fetcher: coalescingFetcher,
            reload: {}
        )
        async let first = coalescingCoordinator.refresh(for: "baby-versioned")
        async let second = coalescingCoordinator.refresh(for: "baby-versioned")
        _ = await (first, second)
        let coalescedCallCount = await coalescingFetcher.callCount()
        require(coalescedCallCount == 1, "same-baby refreshes did not coalesce")

        let older = try changedFixture(versioned, [
            "serverAsOf": "2026-08-08T09:00:00.000Z",
            "updatedAt": "2026-08-08T09:00:00.000Z"
        ])
        let wrongBaby = try changedFixture(versioned, ["babyId": "another-baby"])
        let unsupported = try changedFixture(versioned, ["schemaVersion": 2])
        let malformed = Data("not-json".utf8)

        var semanticObject = try JSONSerialization.jsonObject(with: versioned) as! [String: Any]
        semanticObject["activeTimer"] = [
            "type": "sleep",
            "startTime": "2026-08-08T10:00:00.000Z",
            "timerInstanceId": "stale"
        ]
        let semantic = try JSONSerialization.data(withJSONObject: semanticObject)

        var discardedTimerTransitionObject = try JSONSerialization.jsonObject(with: versioned) as! [String: Any]
        var transitionActivities = discardedTimerTransitionObject["activities"] as! [String: Any]
        var transitionSleep = transitionActivities["sleep"] as! [String: Any]
        transitionSleep["lastSleepEndedAt"] = "2026-08-08T08:30:00.000Z"
        transitionActivities["sleep"] = transitionSleep
        discardedTimerTransitionObject["activities"] = transitionActivities
        let discardedTimerTransition = try JSONSerialization.data(withJSONObject: discardedTimerTransitionObject)
        let transitionStore = TestSnapshotStore()
        transitionStore.bytesByBaby["baby-versioned"] = legacy
        let transitionCoordinator = WidgetSnapshotCoordinator(
            store: transitionStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: discardedTimerTransition),
            reload: { transitionStore.events.append("reload") }
        )
        let discardedTimerSnapshot = await transitionCoordinator.refresh(for: "baby-versioned")
        require(
            discardedTimerSnapshot?.hasActiveTimer(for: .sleep) == false,
            "the locally stopped timer remained visible after reconciliation"
        )
        require(
            transitionStore.bytesByBaby["baby-versioned"] == discardedTimerTransition,
            "an authoritative snapshot could not discard a timer without a completed activity"
        )
        require(
            transitionStore.events == ["write", "reload"],
            "discarding a timer did not refresh the Widget"
        )
        let storedDiscard = try WidgetSnapshotDecoder.decodeCache(
            transitionStore.bytesByBaby["baby-versioned"]!
        ).data
        require(
            storedDiscard.hasActiveTimer(for: .sleep) == false,
            "the stored post-stop display still contained the sleep timer"
        )
        require(
            !storedDiscard.canPresentSleepDerivedTiming(
                pendingSleepStopAt: "2026-08-08T09:45:00.000Z"
            ),
            "a pending Widget stop exposed awake and wake-window timing from the previous sleep"
        )

        let completedAfterDiscard = try changedFixture(versioned, [
            "serverAsOf": "2026-08-08T10:01:00.000Z",
            "updatedAt": "2026-08-08T10:01:00.000Z"
        ])
        let completionCoordinator = WidgetSnapshotCoordinator(
            store: transitionStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: completedAfterDiscard),
            reload: { transitionStore.events.append("reload") }
        )
        let completedAfterStop = await completionCoordinator.refresh(for: "baby-versioned")
        require(
            completedAfterStop?.activities.sleep.lastSleepEndedAt == "2026-08-08T09:45:00.000Z",
            "the completed summary did not install after a Widget stop reconciliation"
        )
        require(
            completedAfterStop?.canPresentSleepDerivedTiming(
                pendingSleepStopAt: "2026-08-08T09:45:00.000Z"
            ) == true,
            "persisted stop completion did not restore awake and wake-window timing"
        )

        let rejectedPayloads = [older, wrongBaby, unsupported, malformed, semantic]
        for rejected in rejectedPayloads {
            let preservingStore = TestSnapshotStore()
            preservingStore.bytesByBaby["baby-versioned"] = versioned
            let rejectingCoordinator = WidgetSnapshotCoordinator(
                store: preservingStore,
                identityReader: identity,
                fetcher: TestSnapshotFetcher(bytes: rejected),
                reload: { preservingStore.events.append("reload") }
            )
            _ = await rejectingCoordinator.refresh(for: "baby-versioned")
            require(
                preservingStore.bytesByBaby["baby-versioned"] == versioned,
                "rejected payload changed cached bytes"
            )
            require(preservingStore.writes == 0 && preservingStore.events.isEmpty, "rejection reloaded the Widget")
        }

        for failure in TestFetchFailure.allCases {
            let preservingStore = TestSnapshotStore()
            preservingStore.bytesByBaby["baby-versioned"] = versioned
            let failingCoordinator = WidgetSnapshotCoordinator(
                store: preservingStore,
                identityReader: identity,
                fetcher: TestSnapshotFetcher(bytes: versioned, failure: failure),
                reload: { preservingStore.events.append("reload") }
            )
            _ = await failingCoordinator.refresh(for: "baby-versioned")
            require(preservingStore.bytesByBaby["baby-versioned"] == versioned, "fetch failure changed cached bytes")
            require(preservingStore.writes == 0 && preservingStore.events.isEmpty, "fetch failure reloaded the Widget")
        }

        let runningFailureStore = TestSnapshotStore()
        runningFailureStore.bytesByBaby["baby-versioned"] = legacy
        let runningFailureCoordinator = WidgetSnapshotCoordinator(
            store: runningFailureStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: versioned, failure: TestFetchFailure.http),
            reload: { runningFailureStore.events.append("reload") }
        )
        _ = await runningFailureCoordinator.refresh(for: "baby-versioned")
        require(
            runningFailureStore.bytesByBaby["baby-versioned"] == legacy,
            "failed summary refresh changed the cached running timer bytes"
        )
        require(
            runningFailureStore.writes == 0 && runningFailureStore.events.isEmpty,
            "failed summary refresh installed or reloaded a partial state"
        )

        let staleStore = TestSnapshotStore()
        staleStore.bytesByBaby["baby-versioned"] = legacy
        let staleIdentity = TestIdentityReader(WidgetSnapshotIdentity(
            accountId: "account-a",
            babyId: "baby-versioned",
            generation: "generation-1",
            timezone: "Europe/Belgrade"
        ))
        let staleFetcher = TestSnapshotFetcher(bytes: versioned)
        await staleFetcher.setOnFetch {
            staleIdentity.value = WidgetSnapshotIdentity(
                accountId: "account-a",
                babyId: "baby-versioned",
                generation: "generation-2",
                timezone: "Europe/Belgrade"
            )
        }
        let staleCoordinator = WidgetSnapshotCoordinator(
            store: staleStore,
            identityReader: staleIdentity,
            fetcher: staleFetcher,
            reload: {}
        )
        _ = await staleCoordinator.refresh(for: "baby-versioned")
        require(staleStore.bytesByBaby["baby-versioned"] == legacy, "stale account generation was installed")

        let localDecoded = try WidgetSnapshotDecoder.decodeCache(localStamped)
        require(localDecoded.kind == .local, "stamped local cache was classified as legacy instead of local")
        require(
            localDecoded.data.localAsOf == "2026-08-08T10:01:00.000Z",
            "local cache did not expose its localAsOf freshness stamp"
        )
        require(
            localDecoded.data.activeTimer?.lockState == "offline",
            "local cache did not preserve the timer's offline lock state"
        )

        let localSurviveIdentity = WidgetSnapshotIdentity(
            accountId: "account-a",
            babyId: "baby-local",
            generation: "generation-1",
            timezone: "Europe/Belgrade"
        )
        let newerServerSnapshot = try changedFixture(versioned, [
            "babyId": "baby-local",
            "serverAsOf": "2026-08-08T10:05:00.000Z",
            "updatedAt": "2026-08-08T10:05:00.000Z",
            "activeTimer": NSNull(),
            "activeTimers": []
        ])
        let surviveStore = TestSnapshotStore()
        surviveStore.bytesByBaby["baby-local"] = localStamped
        let surviveCoordinator = WidgetSnapshotCoordinator(
            store: surviveStore,
            identityReader: TestIdentityReader(localSurviveIdentity),
            fetcher: TestSnapshotFetcher(bytes: newerServerSnapshot),
            reload: { surviveStore.events.append("reload") }
        )
        let survivedSnapshot = await surviveCoordinator.refresh(for: "baby-local")
        require(
            survivedSnapshot?.hasActiveTimer(for: .sleep) == true,
            "an offline-started local timer was erased by a newer server snapshot refresh"
        )
        require(
            survivedSnapshot?.activities.sleep.todayMinutes == 120,
            "server-owned totals were not replaced wholesale during the timer merge"
        )
        let storedSurvived = try WidgetSnapshotDecoder.decodeCache(
            surviveStore.bytesByBaby["baby-local"]!
        ).data
        require(
            storedSurvived.hasActiveTimer(for: .sleep) == true,
            "the merged cache did not retain the locally-known offline timer"
        )
        require(
            storedSurvived.getActiveTimer(for: .sleep)?.lockState == "offline",
            "the merged cache lost the preserved timer's lock state"
        )

        // A pending widget Stop command for the offline timer's type must clear
        // it on the next refresh, so the widget's own Stop button is not
        // defeated by indefinite accountless/offline re-appending.
        let stopStore = TestSnapshotStore()
        stopStore.bytesByBaby["baby-local"] = localStamped
        let stopCoordinator = WidgetSnapshotCoordinator(
            store: stopStore,
            identityReader: TestIdentityReader(localSurviveIdentity),
            fetcher: TestSnapshotFetcher(bytes: newerServerSnapshot),
            pendingStopReader: TestPendingStopReader(["sleep"]),
            reload: { stopStore.events.append("reload") }
        )
        let stoppedSnapshot = await stopCoordinator.refresh(for: "baby-local")
        require(
            stoppedSnapshot?.hasActiveTimer(for: .sleep) == false,
            "an offline-started timer with a pending widget stop command survived the refresh"
        )

        let raceLocalAsOf = try changedFixture(localStamped, [
            "localAsOf": "2026-08-08T10:05:00.000Z",
            "updatedAt": "2026-08-08T10:05:00.000Z",
            "activeTimer": [
                "type": "sleep",
                "startTime": "2026-08-08T09:30:00.000Z",
                "timerInstanceId": "race-timer",
                "lockState": "owned"
            ]
        ])
        let olderServerSnapshot = try changedFixture(versioned, [
            "babyId": "baby-local",
            "serverAsOf": "2026-08-08T10:00:00.000Z",
            "updatedAt": "2026-08-08T10:00:00.000Z",
            "activeTimer": NSNull(),
            "activeTimers": []
        ])
        let raceStore = TestSnapshotStore()
        raceStore.bytesByBaby["baby-local"] = raceLocalAsOf
        let raceCoordinator = WidgetSnapshotCoordinator(
            store: raceStore,
            identityReader: TestIdentityReader(localSurviveIdentity),
            fetcher: TestSnapshotFetcher(bytes: olderServerSnapshot),
            reload: { raceStore.events.append("reload") }
        )
        let raceSnapshot = await raceCoordinator.refresh(for: "baby-local")
        require(
            raceSnapshot?.hasActiveTimer(for: .sleep) == true,
            "a just-written local timer newer than the server snapshot was erased by the refresh race"
        )
        // Second consecutive refresh with the same older server snapshot must
        // still keep the locally-known timer — the merged cache carries the
        // local freshness stamp forward so survival is not single-shot.
        let secondRaceSnapshot = await raceCoordinator.refresh(for: "baby-local")
        require(
            secondRaceSnapshot?.hasActiveTimer(for: .sleep) == true,
            "a locally-known timer was erased on a second refresh (localAsOf stamp not carried forward)"
        )
        let storedRace = try WidgetSnapshotDecoder.decodeCache(
            raceStore.bytesByBaby["baby-local"]!
        ).data
        require(
            storedRace.localAsOf == "2026-08-08T10:05:00.000Z",
            "the merged cache did not retain the local freshness stamp across refreshes"
        )

        var remotePriorObject = try JSONSerialization.jsonObject(with: localStamped) as! [String: Any]
        remotePriorObject["localAsOf"] = "2026-08-08T10:10:00.000Z"
        remotePriorObject["activeTimer"] = [
            "type": "sleep",
            "startTime": "2026-08-08T09:30:00.000Z",
            "timerInstanceId": "remote-timer",
            "isRemote": true
        ]
        remotePriorObject["activeTimers"] = [[
            "type": "sleep",
            "startTime": "2026-08-08T09:30:00.000Z",
            "timerInstanceId": "remote-timer",
            "isRemote": true
        ]]
        let remotePrior = try JSONSerialization.data(withJSONObject: remotePriorObject)
        let remoteResponse = try changedFixture(versioned, [
            "babyId": "baby-local",
            "serverAsOf": "2026-08-08T10:05:00.000Z",
            "updatedAt": "2026-08-08T10:05:00.000Z",
            "activeTimer": NSNull(),
            "activeTimers": []
        ])
        let remoteStore = TestSnapshotStore()
        remoteStore.bytesByBaby["baby-local"] = remotePrior
        let remoteCoordinator = WidgetSnapshotCoordinator(
            store: remoteStore,
            identityReader: TestIdentityReader(localSurviveIdentity),
            fetcher: TestSnapshotFetcher(bytes: remoteResponse),
            reload: { remoteStore.events.append("reload") }
        )
        let remoteSnapshot = await remoteCoordinator.refresh(for: "baby-local")
        require(
            remoteSnapshot?.hasActiveTimer(for: .sleep) == false,
            "a server-owned remote timer survived a server snapshot that no longer lists it"
        )

        // A timeline must not wait on a slow server: it draws from the saved copy,
        // and the request that is still running reloads the widgets afterwards.
        let slowStore = TestSnapshotStore()
        slowStore.bytesByBaby["baby-versioned"] = legacy
        let slowCoordinator = WidgetSnapshotCoordinator(
            store: slowStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: versioned, delayNanoseconds: 400_000_000),
            reload: { slowStore.events.append("reload") }
        )
        let slowStartedAt = Date()
        let drawnWhileWaiting = await slowCoordinator.refresh(
            for: "baby-versioned",
            waitingAtMostNanoseconds: 50_000_000
        )
        require(
            Date().timeIntervalSince(slowStartedAt) < 0.3,
            "a timeline waited for a slow server instead of drawing the saved copy"
        )
        require(
            drawnWhileWaiting == (try? WidgetSnapshotDecoder.decodeCache(legacy).data),
            "a timeline that stopped waiting did not draw the saved copy"
        )
        require(slowStore.events.isEmpty, "the saved copy changed before the server answered")
        try await Task.sleep(nanoseconds: 900_000_000)
        require(
            slowStore.bytesByBaby["baby-versioned"] == versioned,
            "the request a timeline stopped waiting for did not store its answer"
        )
        require(
            slowStore.events == ["write", "reload"],
            "a late answer that changes the display did not reload the widgets once"
        )

        let slowSameStore = TestSnapshotStore()
        slowSameStore.bytesByBaby["baby-versioned"] = versioned
        let slowSameCoordinator = WidgetSnapshotCoordinator(
            store: slowSameStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: versioned, delayNanoseconds: 200_000_000),
            reload: { slowSameStore.events.append("reload") }
        )
        _ = await slowSameCoordinator.refresh(
            for: "baby-versioned",
            waitingAtMostNanoseconds: 50_000_000
        )
        try await Task.sleep(nanoseconds: 600_000_000)
        require(
            slowSameStore.events.isEmpty,
            "a late answer that shows the same thing reloaded the widgets"
        )

        let quickStore = TestSnapshotStore()
        quickStore.bytesByBaby["baby-versioned"] = legacy
        let quickCoordinator = WidgetSnapshotCoordinator(
            store: quickStore,
            identityReader: identity,
            fetcher: TestSnapshotFetcher(bytes: versioned),
            reload: { quickStore.events.append("reload") }
        )
        let drawnFresh = await quickCoordinator.refresh(
            for: "baby-versioned",
            waitingAtMostNanoseconds: 2_000_000_000
        )
        require(
            drawnFresh == (try? WidgetSnapshotDecoder.decodeNetwork(versioned, expectedBabyId: "baby-versioned")),
            "a timeline did not draw the server's answer when it came in time"
        )
        try await Task.sleep(nanoseconds: 100_000_000)
        require(
            quickStore.events == ["write"],
            "an answer that came in time reloaded the timeline that was already drawing it"
        )

        print("PASS: Swift decoder and coordinator preserve one coherent Widget snapshot")
    }
}
