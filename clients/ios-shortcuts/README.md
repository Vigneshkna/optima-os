# Optima OS — iPhone Shortcuts Pack (Phase 1)

Exact, action-by-action Apple Shortcuts blueprints for all 5 Phase 1 iPhone workflows. Every Shortcut talks directly to your self-hosted Optima OS API over HTTPS (Cloudflare Tunnel or Caddy) using a scoped Bearer token — **$0/month, zero third-party automation SaaS**.

---

## Prerequisites (One-Time iPhone Setup)

1. **Create a scoped Bearer token** in your Oracle `.env` (`OPTIMA_API_TOKENS`) with scopes:
   `["ingest", "reminders", "briefing", "dashboard", "tier:standard", "tier:personal_private", "tier:financial"]` (only include the privacy tiers you want this iPhone to access).
2. **Create the local Outbox folder** in the Apple **Files** app:
   - Open **Files -> On My iPhone** -> create folder **`Optima`** -> inside it create **`Outbox`**.
   - Path: `On My iPhone/Optima/Outbox/`
3. **Allow silent local cleanup after SHA-256 verification** (required for **Optima Sync**):
   - Open iPhone **Settings -> Apps -> Shortcuts -> Advanced**.
   - Toggle **Allow Deleting Without Confirmation** -> **ON**.
   - _(Optima Sync NEVER deletes an `.m4a` file until the server returns `verified_sha256` matching the iPhone's local SHA-256 digest verbatim.)_
4. **Optional shared config pattern:** Instead of pasting your API URL and Bearer token into all 5 Shortcuts, you can keep a small helper Shortcut or a local file, or paste `https://api.yourdomain.com` and `Bearer <YOUR_SCOPED_TOKEN>` into each Shortcut's `Text` / `Headers` action. Never share Shortcuts containing your token via iCloud Links.

---

## Shortcut 1: Optima Quick Note

**Trigger:** iPhone Action Button, Lock Screen widget, or Siri ("Hey Siri, Optima Quick Note").
**Purpose:** Captures a short voice memo on-device, sends it with your current open Apple Reminders to `POST /api/ingest` (JSON mode), and applies returned `actions` (`create`, `complete`, `update`) directly to Apple Reminders.

### Exact Action Sequence

1. **Dictate Text** _(or **Record Audio** -> **Transcribe Audio** on iOS 18+ for offline on-device transcription)_
   - Language: Default
   - Stop Listening: After Pause
   - _(Save output as `Transcript`)_
2. **If** `Transcript` **does not have any value**
   - **Stop This Shortcut**
3. **End If**
4. **Find Reminders**
   - Filter: **Is Not Completed**
   - Sort by: Creation Date (Oldest First)
   - Limit: **ON** -> `100`
5. **Get Details of Reminders** -> **Title** from `Reminders`
   - _(Produces a list of open reminder titles for duplicate-free matching)_
6. **Dictionary** _(Build JSON request body — or use a `Get Contents of URL` JSON body directly)_:
   - `transcript` (Text): `Transcript`
   - `open_reminders` (Array): `Title` (from step 5)
   - `source_device` (Text): `iPhone`
   - `privacy_tier` (Text): `standard` _(optional — omit to default to `standard`)_
7. **Get Contents of URL**
   - URL: `https://api.yourdomain.com/api/ingest`
   - Method: **POST**
   - Headers:
     - `Authorization`: `Bearer <YOUR_SCOPED_TOKEN>`
     - `Content-Type`: `application/json`
   - Request Body: **File** -> select the `Dictionary` from step 6 _(or choose **JSON** and map the keys above)_
8. **Get Dictionary from Input** (`Contents of URL`)
9. **Get Dictionary Value** -> Key: `actions` from `Dictionary`
10. **Repeat with Each** item in `Dictionary Value` (`Repeat Item`):
    - **Get Dictionary Value** -> Key: `op` from `Repeat Item` _(save as `Op`)_
    - **Get Dictionary Value** -> Key: `title` from `Repeat Item` _(save as `ActionTitle`)_
    - **Get Dictionary Value** -> Key: `match_title` from `Repeat Item` _(save as `MatchTitle`)_
    - **Get Dictionary Value** -> Key: `due` from `Repeat Item` _(save as `DueDate`)_
    - **Get Dictionary Value** -> Key: `notes` from `Repeat Item` _(save as `ActionNotes`)_
    - **If** `Op` **is** `create`:
      - **Add New Reminder**: Title = `ActionTitle`, Alert = `DueDate` (if present), Notes = `ActionNotes`
    - **End If**
    - **If** `Op` **is** `complete`:
      - **Find Reminders**: Where **Title** is `MatchTitle` AND **Is Not Completed** (Limit: `1`)
      - **Edit Reminder**: Set **Is Completed** to **Yes** on `Reminders`
    - **End If**
    - **If** `Op` **is** `update`:
      - **Find Reminders**: Where **Title** is `MatchTitle` AND **Is Not Completed** (Limit: `1`)
      - **Edit Reminder**: Update **Due Date** = `DueDate` and **Notes** = `ActionNotes` on `Reminders`
    - **End If**
11. **End Repeat**
12. **Show Notification**
    - Title: `Optima Captured`
    - Body: `Saved to graph & synced Reminders.`

---

## Shortcut 2: Optima Capture (Offline-Safe Meeting Recorder)

**Trigger:** Lock Screen / Control Center / Action Button.
**Purpose:** Records a 30–90 minute meeting or voice dump completely offline and saves the compressed `.m4a` file safely into `On My iPhone/Optima/Outbox/` for later background upload by **Optima Sync**.

### Exact Action Sequence

1. **Record Audio**
   - Audio Quality: **Normal** _(creates compact AAC `.m4a`, ~30 MB per 60 min — safely under Cloudflare Tunnel's 100 MB body cap)_
   - Start Recording: **Immediately**
   - Finish Recording: **On Tap**
2. **Format Date** (`Current Date`)
   - Date Format: **Custom**
   - Format String: `yyyy-MM-dd_HH-mm-ss`
3. **Set Name**
   - Input: `Recorded Audio`
   - Name: `meeting_<Formatted Date>.m4a`
   - Don't Include File Extension: **OFF**
4. **Save File**
   - Input: `Renamed Item`
   - Ask Where to Save: **OFF**
   - Destination Path: `On My iPhone/Optima/Outbox/`
   - Overwrite If File Exists: **OFF**
5. **Show Notification**
   - Title: `Optima Capture Saved`
   - Body: `Stored offline in Optima/Outbox. Optima Sync will upload automatically.`

---

## Shortcut 3: Optima Sync (SHA-256 Verified Upload & Safe Delete)

**Trigger:** Personal Automations (Wi-Fi connected & Charger connected) + manual run.
**Purpose:** Loops every `.m4a`/`.wav`/`.mp3` in `Outbox/`, computes its local SHA-256 hash, uploads the raw binary to `POST /api/ingest` with `X-File-SHA256`, verifies that the API returned an exact `verified_sha256` match, and **ONLY deletes the local audio file on an exact match**. Duplicates (`200 OK`) also return `verified_sha256` so interrupted retries clean up idempotently.

### Exact Action Sequence

1. **Get Contents of Folder**
   - Folder: `On My iPhone/Optima/Outbox`
2. **Filter Files** -> `Contents of Folder`
   - Match **Any** of: **File Extension** **is** `m4a` / **File Extension** **is** `wav` / **File Extension** **is** `mp3`
   - _(Only allowlisted audio is ever uploaded or deleted; anything else in `Outbox/` is left untouched.)_
3. **Repeat with Each** file in `Files` (`Repeat Item`):
   - **Generate Hash**
     - Input: `Repeat Item`
     - Type: **SHA256**
     - _(Save as `LocalHash`)_
   - **Change Case** -> **lowercase** on `LocalHash` _(guarantees exact match against API's lowercase hex `verified_sha256`)_
   - **Set Variable** -> `LocalHashLower` = `Updated Text` _(explicitly named so later steps cannot be wired to an empty magic variable)_
   - **Get Details of Files** -> **File Extension** of `Repeat Item` -> **Change Case** -> **lowercase**
   - **Get Dictionary Value** -> Key: `Updated Text` from **Dictionary** `{ m4a: audio/mp4, wav: audio/wav, mp3: audio/mpeg }` _(save as `AudioMime`; the API rejects uploads whose bytes don't match the declared type)_
   - **Get Contents of URL**
     - URL: `https://api.yourdomain.com/api/ingest`
     - Method: **POST**
     - Headers:
       - `Authorization`: `Bearer <YOUR_SCOPED_TOKEN>`
       - `Content-Type`: `AudioMime`
       - `X-File-SHA256`: `LocalHashLower`
       - `X-Source-Device`: `iPhone`
       - `X-Event-Type`: `audio_meeting`
       - `X-Privacy-Tier`: `standard`
     - Request Body: **File** -> `Repeat Item`
   - **Get Dictionary from Input** (`Contents of URL`)
   - **Get Dictionary Value** -> Key: `verified_sha256` from `Dictionary` _(save as `ServerHash`)_
   - **If** **All** of the following are true _(exact SHA-256 match!)_:
     - Condition: `ServerHash` **has any value**
     - Condition: `ServerHash` **is** `LocalHashLower`
   - _(Inside the **If** branch)_ **Delete Files**: `Repeat Item`
     - Delete Immediately: **ON** _(requires Settings -> Shortcuts -> Advanced -> Allow Deleting Without Confirmation = ON)_
   - **Otherwise**
     - **Show Notification**: Title = `Optima Sync Retrying Later`, Body = `Hash mismatch or offline — kept local audio file safely.`
   - **End If**
4. **End Repeat**

### Recommended Personal Automations for Optima Sync

Open the **Shortcuts** app -> **Automation** tab -> **+** -> **Create Personal Automation**:

1. **Wi-Fi Trigger:** **Wi-Fi** -> Choose your home/office network -> **Is Joined** -> **Run Immediately** (Notify When Run: OFF) -> Run Shortcut **`Optima Sync`**.
2. **Charger Trigger:** **Charger** -> **Is Connected** -> **Run Immediately** (Notify When Run: OFF) -> Run Shortcut **`Optima Sync`**.

---

## Shortcut 4: Optima Reminders Diff (Bidirectional Completion Sync)

**Trigger:** Personal Automation — **"When Reminders is Closed"**.
**Purpose:** Whenever you check off tasks in Apple Reminders (including from your Home Screen Reminders widget), syncs recently completed items back to Optima OS via `POST /api/sync/reminders` so matching `task` nodes are marked `done` and linked blockers are unblocked.

### Exact Action Sequence

1. **Find Reminders**
   - Filter: **All** of the following are true:
     - **Is Completed**
     - **Completion Date** is in the last **1 day**
   - Sort by: Completion Date (Latest First)
   - Limit: **ON** -> `100`
2. **Count** Items in `Reminders`
3. **If** `Count` **is** `0`
   - **Stop This Shortcut**
4. **End If**
5. **Repeat with Each** item in `Reminders` (`Repeat Item`):
   - **Format Date** (`Completion Date` of `Repeat Item`) -> Date Format: **ISO 8601** _(Include Time: ON)_
   - **Dictionary**:
     - `title` (Text): `Title` of `Repeat Item`
     - `completed_at` (Text): `Formatted Date`
   - **Add to Variable**: Variable Name = `CompletedList`, Input = `Dictionary`
6. **End Repeat**
7. **Dictionary** _(Root payload)_:
   - `completed` (Array): `CompletedList`
   - `source_device` (Text): `iPhone`
8. **Get Contents of URL**
   - URL: `https://api.yourdomain.com/api/sync/reminders`
   - Method: **POST**
   - Headers:
     - `Authorization`: `Bearer <YOUR_SCOPED_TOKEN>`
     - `Content-Type`: `application/json`
   - Request Body: **File** -> `Dictionary` from step 7

### Recommended Personal Automation

- **Automation -> + -> App** -> Choose **Reminders** -> **Is Closed** -> **Run Immediately** (Notify When Run: OFF) -> Run Shortcut **`Optima Reminders Diff`**.

---

## Shortcut 5: Optima Morning Briefing

**Trigger:** Time-of-Day Personal Automation (e.g., `7:30 AM` daily).
**Purpose:** Fetches your calm, local-only daily briefing from `GET /api/briefing` (top open tasks, recent meetings, due financial reminders, and anonymized recovery state) and delivers it as a native notification (with optional spoken readout).

### Exact Action Sequence

1. **Get Contents of URL**
   - URL: `https://api.yourdomain.com/api/briefing`
   - Method: **GET**
   - Headers:
     - `Authorization`: `Bearer <YOUR_SCOPED_TOKEN>`
     - `Accept`: `application/json`
2. **Get Dictionary from Input** (`Contents of URL`)
3. **Get Dictionary Value** -> Key: `message` from `Dictionary` _(save as `BriefingText`)_
4. **If** `BriefingText` **has any value**
   - **Show Notification**
     - Title: `Optima Morning Briefing`
     - Body: `BriefingText`
   - _(Optional)_ **Speak Text**: `BriefingText` _(Wait Until Finished: OFF)_
5. **End If**

### Recommended Personal Automation

- **Automation -> + -> Time of Day** -> `7:30 AM` -> **Daily** -> **Run Immediately** (Notify When Run: OFF) -> Run Shortcut **`Optima Morning Briefing`**.
