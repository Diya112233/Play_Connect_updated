# MongoDB Concepts Coverage (Backend)

This project backend now demonstrates these MongoDB concepts:

1. CRUD
- Create: `POST /api/events`, `POST /api/signup`
- Read: `GET /api/events`, `GET /api/player/registrations`
- Update: `PUT /api/events/:id`, `PATCH /api/events/:id/registrations/:registrationId/status`
- Delete: `DELETE /api/events/:id`, `DELETE /api/events/:id/register`

2. Nested Documents
- `registrations` is an embedded subdocument array in each event.
- Registration status update uses positional nested update:
  - `PATCH /api/events/:id/registrations/:registrationId/status`

3. Update Operators
- `$set`: event update and nested registration status update
- `$inc`: participant counters on register/cancel
- `$push`: add new registration
- `$pull`: remove registration and remove tags
- `$addToSet` + `$each`: add unique event tags

4. Arrays
- `registrations` (array of subdocuments)
- `tags` (array of strings)

5. Indexing
Indexes are created in schema:
- `userSchema.index({ user_type: 1, created_at: -1 })`
- `eventSchema.index({ sport: 1, event_date: 1 })`
- `eventSchema.index({ organizer_id: 1, status: 1 })`
- `eventSchema.index({ 'registrations.player_id': 1 })`
- `eventSchema.index({ shard_partition: 1, _id: 1 })`

6. Sharding (Sharding-Ready + Cluster Commands)
Schema includes shard key:
- `shard_partition` field
- `shardKey: { shard_partition: 1 }`

To enable sharding on a MongoDB cluster (mongos shell):

```javascript
sh.enableSharding('playConnect')
sh.shardCollection('playConnect.events', { shard_partition: 1, _id: 1 })
```

7. Aggregation
- `GET /api/analytics/events-by-sport`
  - Uses `$match`, `$group`, `$project`, `$sort`
- `GET /api/analytics/organizer-summary`
  - Uses `$match`, `$group`, `$project`, `$sort`

8. Projection
- `GET /api/events/compact` uses `.select(...)`
- `GET /api/users/compact` uses `.select(...)`

## Optional Test Payloads

Add tags:
```http
PATCH /api/events/<eventId>/tags/add
Content-Type: application/json

{ "tags": ["weekend", "knockout", "indoor"] }
```

Remove tags:
```http
PATCH /api/events/<eventId>/tags/remove
Content-Type: application/json

{ "tags": ["indoor"] }
```
