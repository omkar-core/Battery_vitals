# Battery Vital — Database Architecture & Schemas (DATABASE.md)

## 1. Dual-Database Architecture Overview

Battery Vital implements a **hybrid dual-database strategy** balancing sub-second real-time telemetry streaming with long-term time-series analytics and high-compliance audit storage.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           Dual-Database Model                               │
│                                                                             │
│   ESP32 Edge Node (1.5s loop)                                               │
│       │                                                                     │
│       ▼                                                                     │
│   Firebase Realtime Database (WebSocket Fanout) ──► Sub-Second Web Clients  │
│       │                                                                     │
│       ▼ (Periodic Sync Worker: /api/sync-to-mongo every 5 min)              │
│   MongoDB Atlas (Document Persistence) ───────────► Historical & Analytics  │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Firebase Realtime Database (Operational Cache)

### 2.1 Complete JSON Tree Structure
```json
{
  "live_data": {
    "BAT001": {
      "timestamp": 1758544200000,
      "device_token": "token_verified_hash",
      "battery": {
        "voltage": 12.64,
        "batteryVoltage": 12.64,
        "loadSupplyVoltage": 12.6155,
        "loadVoltage": 12.6155,
        "shuntVoltage": 0.0245,
        "shuntVoltage_mV": 24.5,
        "current": 2.45,
        "loadCurrent": 2.45,
        "power": 30.91,
        "loadPower": 30.91,
        "resistance": 12.5,
        "soc": 84,
        "soh": 98,
        "bhi": 8,
        "safety": "SAFE"
      },
      "environmental": {
        "temperature": 26.4,
        "humidity": 52.0,
        "dht_source": "DHT11_LIVE",
        "heatIndex": 26.8,
        "dewPoint": 15.6,
        "mq2": 320,
        "mq2_adc": 320,
        "mq2_ppm": null,
        "mq2_calibrated": false,
        "mq135": 110,
        "mq135_adc": 110,
        "mq135_ppm": null,
        "mq135_calibrated": false,
        "aqi": 38
      },
      "hardware": {
        "auto_mode": true,
        "led_green": true,
        "led_yellow": false,
        "led_red": false,
        "buzzer": false,
        "buzzer_mode": "off",
        "wifi_rssi": -62,
        "heap_free": 238410
      },
      "self_test": {
        "passed": true,
        "ina_ack": true,
        "dht_ok": true,
        "mq2_ok": true,
        "mq135_ok": true,
        "gpio_ok": true,
        "buzzer_ok": true,
        "wifi_ok": true,
        "config_ok": true,
        "timestamp": 1758544000000
      },
      "calibration": {
        "zero_current_offset": 0.012,
        "calibrated_at": 1758540000000
      },
      "sensor_confidence": {
        "inaConfidence": 1.0,
        "dhtConfidence": 1.0,
        "mqConfidence": 1.0,
        "overallConfidence": 1.0
      }
    }
  },
  "commands": {
    "BAT001": {
      "command": "CALIBRATE_ZERO",
      "auto_mode": true,
      "led_green": true,
      "led_yellow": false,
      "led_red": false,
      "buzzer": false,
      "buzzer_mode": "off",
      "updatedAt": 1758544200000
    }
  },
  "alerts": {
    "BAT001": {
      "active": {
        "alert_101": {
          "id": "alert_101",
          "type": "overvoltage",
          "severity": "critical",
          "message": "Pack voltage 14.7V exceeded maximum limit of 14.6V",
          "timestamp": 1718000000000,
          "acknowledged": false
        }
      }
    }
  }
}
```

### 2.2 Security Rules Specification
```json
{
  "rules": {
    "live_data": {
      ".read": true,
      "$batteryId": {
        ".write": "auth != null"
      }
    },
    "commands": {
      ".read": true,
      "$batteryId": {
        ".write": "auth != null"
      }
    },
    "alerts": {
      ".read": true,
      ".write": "auth != null"
    },
    "users": {
      ".read": "auth != null",
      ".write": "auth != null"
    }
  }
}
```

---

## 3. MongoDB Atlas (Persistent Historical Store)

### 3.1 Collection: `readings` (Time-Series Telemetry)
Stores granular telemetry snapshots synced every 5 minutes from Firebase RTDB.

```javascript
// Document Schema Example
{
  "_id": ObjectId("66671a5c1a2b3c4d5e6f7a8b"),
  "deviceId": "BAT001",
  "timestamp": ISODate("2024-06-10T14:30:00.000Z"),
  "battery": {
    "voltage": 12.64,
    "current": 2.45,
    "power": 30.97,
    "shuntVoltage": 0.0245,
    "resistance": 12.5,
    "soc": 84,
    "soh": 98,
    "bhi": 8
  },
  "environmental": {
    "temperature": 26.4,
    "humidity": 52.0,
    "heatIndex": 26.8,
    "dewPoint": 15.6,
    "mq2": 320,
    "mq135": 110,
    "aqi": 38
  },
  "hardware": {
    "led_green": true,
    "led_yellow": false,
    "led_red": false,
    "buzzer": false,
    "wifi_rssi": -62,
    "heap_free": 238410
  },
  "safety_status": "SAFE",
  "created_at": ISODate("2024-06-10T14:35:01.000Z")
}
```

#### Indexing Strategy
```javascript
db.readings.createIndex({ deviceId: 1, timestamp: -1 });
db.readings.createIndex({ "battery.voltage": 1 });
db.readings.createIndex({ "environmental.temperature": 1 });
db.readings.createIndex({ safety_status: 1 });
```

---

### 3.2 Collection: `alerts` (Historical Audit Log)
Stores every alert event, threshold violation, operator acknowledgment, and resolution record.

```javascript
{
  "_id": ObjectId("66671a5c1a2b3c4d5e6f7a8c"),
  "deviceId": "BAT001",
  "type": "thermal_critical",
  "severity": "critical",
  "message": "Cell temperature reached 46.2°C (trip threshold: 45.0°C)",
  "metric": "temperature",
  "threshold": 45.0,
  "measured_value": 46.2,
  "timestamp": ISODate("2024-06-10T14:30:00.000Z"),
  "acknowledged": true,
  "acknowledged_by": "usr_admin_01",
  "acknowledged_at": ISODate("2024-06-10T14:31:15.000Z"),
  "resolved": false,
  "resolved_at": null,
  "created_at": ISODate("2024-06-10T14:30:05.000Z")
}
```

#### Indexing Strategy
```javascript
db.alerts.createIndex({ deviceId: 1, timestamp: -1 });
db.alerts.createIndex({ severity: 1, acknowledged: 1 });
db.alerts.createIndex({ type: 1 });
```

---

### 3.3 Collection: `users` (Role-Based Access Profiles)
Stores user account profiles, assigned roles, and permission entitlements.

```javascript
{
  "_id": ObjectId("66671a5c1a2b3c4d5e6f7a8d"),
  "id": "usr_admin_01",
  "name": "Chief Battery Engineer",
  "email": "admin@example.com",
  "role": "admin",
  "title": "Lead Power Systems Engineer",
  "department": "Energy Storage & Safety",
  "avatar": "🛡️",
  "status": "active",
  "lastActive": ISODate("2024-06-10T14:30:00.000Z"),
  "createdAt": ISODate("2024-01-01T00:00:00.000Z")
}
```

#### Indexing Strategy
```javascript
db.users.createIndex({ id: 1 }, { unique: true });
db.users.createIndex({ email: 1 }, { unique: true });
```

---

### 3.4 Collection: `ai_diagnostics` (Cached Gemini Evaluations)
Maintains structured AI diagnostic responses with automatic TTL eviction.

```javascript
{
  "_id": ObjectId("66671a5c1a2b3c4d5e6f7a8e"),
  "deviceId": "BAT001",
  "fingerprint": "v12.6_t26.4_bhi8_soc84",
  "timestamp": ISODate("2024-06-10T14:30:00.000Z"),
  "telemetry_snapshot": {
    "voltage": 12.64,
    "current": 2.45,
    "temperature": 26.4,
    "mq2": 320,
    "bhi": 8
  },
  "analysis": {
    "overall_status": "SAFE",
    "safety_score": 92,
    "risk_level": "low",
    "summary": "Battery pack is operating inside normal electrical and thermal envelopes.",
    "recommendations": [
      "Operating parameters nominal; continue current 2.45A discharge profile."
    ],
    "predicted_issues": [],
    "failure_probability": {
      "30_days": 1.2,
      "90_days": 4.5,
      "1_year": 18.0
    }
  },
  "model_used": "gemini-1.5-flash",
  "response_time_ms": 1120,
  "created_at": ISODate("2024-06-10T14:30:02.000Z")
}
```

#### Indexing Strategy
```javascript
db.ai_diagnostics.createIndex({ deviceId: 1, timestamp: -1 });
db.ai_diagnostics.createIndex({ fingerprint: 1 });
// TTL Index: automatically delete records after 7 days (604,800 seconds)
db.ai_diagnostics.createIndex({ created_at: 1 }, { expireAfterSeconds: 604800 });
```

---

### 3.5 Collection: `battery_profiles` (Hardware & Chemistry Operating Envelopes)
Stores configured battery packs, envelope limits (max 25V bus, 15A current, 200W power), and metadata.

```javascript
{
  "_id": ObjectId("66671a5c1a2b3c4d5e6f7a8f"),
  "batteryId": "BAT001",
  "profileName": "Custom LiFePO4 4S 100Ah",
  "chemType": "LIFEPO4",
  "nominalVoltage": 12.8,
  "capacityAh": 100,
  "minVoltage": 10.0,
  "maxVoltage": 14.6,
  "maxContinuousCurrent": 15.0,
  "maxPower": 200.0,
  "seriesCount": 4,
  "parallelCount": 1,
  "chargeTempRange": [0, 45],
  "dischargeTempRange": [-20, 60],
  "serialNumber": "SN-LFP-2024-0012",
  "manufacturer": "AmpereTime",
  "cellModel": "IFR26650-3400",
  "bmsType": "Smart-BMS-UART",
  "useCase": "Solar Energy Storage",
  "manufactureDate": "2024-01-15",
  "installDate": "2024-03-01",
  "maxChargeRateC": 0.5,
  "maxDischargeRateC": 1.0,
  "energyWh": 1280,
  "cycleLifeRating": 4000,
  "internalResistanceNominalMilliOhm": 12.0,
  "status": "ACTIVE",
  "verificationStatus": "VERIFIED",
  "updatedAt": ISODate("2026-09-22T17:40:00.000Z")
}
```

#### Indexing Strategy
```javascript
db.battery_profiles.createIndex({ batteryId: 1 }, { unique: true });
db.battery_profiles.createIndex({ status: 1 });
```

---

### 3.6 Collection: `connection_events` (Battery Attachment & Contact Lifecycle)
Tracks physical connection lifecycle events (`DISCONNECTED`, `CONNECTING`, `STABILIZING`, `CONNECTED`, `UNSTABLE_CONTACT`, `DISCONNECTING`) and session UUIDs.

```javascript
{
  "_id": ObjectId("66671a5c1a2b3c4d5e6f7a90"),
  "sessionId": "b8e1f0e2-63b7-4c7b-9f4a-8d3419bb9c1a",
  "batteryId": "BAT001",
  "eventType": "CONNECTED",
  "voltage": 12.64,
  "current": 0.15,
  "timestamp": 1758540000000,
  "createdAt": ISODate("2026-09-22T17:40:00.000Z")
}
```

#### Indexing Strategy
```javascript
db.connection_events.createIndex({ batteryId: 1, timestamp: -1 });
db.connection_events.createIndex({ sessionId: 1 });
```

---

### 3.7 Collection: `audit_log` (Immutable Configuration Audit Trail)
Append-only log of configuration changes, threshold tuning, and profile mutations.

```javascript
{
  "_id": ObjectId("66671a5c1a2b3c4d5e6f7a91"),
  "action": "UPDATE_BATTERY_PROFILE",
  "entityType": "battery_profile",
  "entityId": "BAT001",
  "actorId": "usr_admin_01",
  "actorEmail": "admin@example.com",
  "clientIp": "192.168.1.100",
  "previousState": { "maxVoltage": 14.4 },
  "newState": { "maxVoltage": 14.6 },
  "timestamp": ISODate("2026-09-22T17:45:00.000Z")
}
```

#### Indexing Strategy
```javascript
db.audit_log.createIndex({ entityId: 1, timestamp: -1 });
db.audit_log.createIndex({ actorId: 1, timestamp: -1 });
db.audit_log.createIndex({ action: 1 });
```

---

## 4. Data Lifecycle & Retention Policies

| Data Layer | Retention Window | Storage Target | Archival / Pruning Policy |
|---|---|---|---|
| **Live Stream** | Latest state only | Firebase RTDB | Overwritten in-place every 1.5 seconds |
| **Active Alerts** | Until resolved | Firebase RTDB | Moved to MongoDB `alerts` upon resolution |
| **Telemetry History** | 5 Years | MongoDB Atlas | Partitioned by `deviceId` + `year_month` |
| **Battery Profiles** | Active + Versioned | MongoDB Atlas | Persistent asset records |
| **Connection Events** | 1 Year | MongoDB Atlas | Scoped to session UUIDs |
| **AI Evaluations** | 7 Days | MongoDB Atlas | Automatic TTL deletion index |
| **Audit Logs** | Permanent | MongoDB Atlas | Tamper-proof, append-only records |

---

## 5. Backup & Disaster Recovery

- **Continuous Point-in-Time Recovery (PITR)**: Configured in MongoDB Atlas with 1-minute granularity for 35 days.
- **Automated Daily Snapshots**: Retained for 90 days across 3 distinct geographic cloud regions.
- **Failover**: Automatic multi-node replica set election completes within <5 seconds without data loss.
