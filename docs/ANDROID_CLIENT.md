# Android client notes

## Do not ship an API key in the app

Anyone can unpack an APK. A workspace API key in it gives every user, and everyone who downloads it, the key's full access to that workspace. R8, `BuildConfig`, and native code only slow that down.

```
Compose app  --(your user's token)-->  your backend (BFF)  --(API key)-->  /api/v1
```

The backend holds the key, knows who the user is, and decides what they may see. A key stored on the device is acceptable only for hardware you control, such as a kiosk: give it the fewest scopes and an expiry, and revoke it if the device is lost.

## Contract

`openapi.yaml` is the source of truth. What matters in Kotlin:

| Topic | Rule |
| --- | --- |
| Money | `amountKes` is a whole number of shillings. Use `Long?`, never `Double` |
| Times | ISO 8601 in UTC. Parse with `Instant`, show in the workspace time zone |
| Unknown fields | Ignore them; fields will be added |
| Unknown enum values | Map to a fallback; do not crash |
| Errors | Branch on `error.code`, show `error.message`, log `error.requestId` |

```kotlin
@Serializable
data class RecordDto(
    val id: String,
    val code: String,
    val title: String,
    val status: String,
    val summary: String? = null,
    val amountKes: Long? = null,
    val tags: List<String> = emptyList(),
    val archivedAt: String? = null,
    val createdAt: String,
    val updatedAt: String,
)

@Serializable data class ApiErrorBody(val code: String, val message: String, val requestId: String)
@Serializable data class ApiErrorEnvelope(val error: ApiErrorBody)

val ApiJson = Json { ignoreUnknownKeys = true; explicitNulls = false }
```

## Retries on poor networks

A timeout does not mean the request failed. Make the key when the user taps Save, store it with the draft, and reuse it on every attempt:

```kotlin
@Entity
data class PendingRecord(
    @PrimaryKey val idempotencyKey: String = UUID.randomUUID().toString(),
    val code: String,
    val title: String,
    val amountKes: Long?,
)
```

Send it from WorkManager with a network constraint. Pass the key through your backend as `Idempotency-Key`.

| Status | Do this |
| --- | --- |
| 201 | Done. `Idempotency-Replayed: true` means an earlier attempt had worked |
| 400, 402, 403 | Stop and show the message. Retrying will not help |
| 409 | Stop. `IDEMPOTENCY_CONFLICT`: the draft changed after a send, so use a new key. `DUPLICATE_CODE`: ask for another code |
| 401 | The backend's key is missing, expired, or revoked. Alert yourself, not the user |
| 429 | Wait for `Retry-After` |
| 5xx or no answer | Retry with backoff and the same key |

Keys are remembered for 24 hours. Ask the user to review drafts older than that before sending.

## Signing people in

`/api/auth` uses cookies for the web app. For a native app that signs users in, add a token flow on your backend, such as Better Auth's bearer plugin, rather than copying cookies by hand.
