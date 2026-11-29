import SwiftUI

private let ink = Color(red: 0.14, green: 0.13, blue: 0.21)
private let violet = Color(red: 0.33, green: 0.25, blue: 0.45)
private let paper = Color(red: 0.98, green: 0.97, blue: 0.96)
private let launchDate = Date(timeIntervalSince1970: 1_799_049_600) // January 4, 2027, 08:00 UTC
private let roolinxURL = URL(string: "https://trymachi.com/")!

@main struct CookistApp: App {
    var body: some Scene {
        WindowGroup {
            TimelineView(.periodic(from: Calendar.current.startOfDay(for: .now), by: 1)) { context in
                ContentView(now: context.date)
            }
            .tint(violet)
        }
    }
}

private struct ContentView: View {
    let now: Date

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 32) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("Roolinx").font(.title2.bold())
                    Text("By Machi").font(.caption.weight(.semibold)).foregroundStyle(violet)
                }

                if now < launchDate {
                    let seconds = Int(ceil(launchDate.timeIntervalSince(now)))
                    let days = seconds / 86_400
                    let hours = seconds / 3_600 % 24
                    let minutes = seconds / 60 % 60
                    let remainder = seconds % 60

                    VStack(alignment: .leading, spacing: 18) {
                        Text("Coming soon").font(.caption.bold()).textCase(.uppercase).foregroundStyle(violet)
                        Text("Roolinx is\nalmost here.").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                        Text("Launching January 4, 2027 at midnight Pacific Time.").foregroundStyle(violet)
                        Divider()
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 20) {
                                unit("Days", days)
                                unit("Hours", hours)
                                unit("Minutes", minutes)
                                unit("Seconds", remainder)
                            }
                            VStack(alignment: .leading, spacing: 12) {
                                HStack(spacing: 20) {
                                    unit("Days", days)
                                    unit("Hours", hours)
                                }
                                HStack(spacing: 20) {
                                    unit("Minutes", minutes)
                                    unit("Seconds", remainder)
                                }
                            }
                        }
                    }
                } else {
                    VStack(alignment: .leading, spacing: 18) {
                        Text("Roolinx is live.").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                        Link("Open Roolinx in your browser", destination: roolinxURL)
                            .buttonStyle(.borderedProminent)
                    }
                }
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(ink)
        .background(paper.ignoresSafeArea())
    }

    private func unit(_ label: String, _ value: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(String(format: "%02d", value)).font(.title.bold().monospacedDigit())
            Text(label).font(.caption.weight(.semibold)).foregroundStyle(violet)
        }
        .fixedSize(horizontal: true, vertical: false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(value) \(label)")
    }
}
