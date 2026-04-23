const express = require('express');
const mongoose = require('mongoose');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const fileUpload = require('express-fileupload');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const app = express();
const PORT = 2005;

// ─── Middleware ───────────────────────────────────────────────────────────────

app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(fileUpload());

app.use(session({
    secret: process.env.SESSION_SECRET || 'playconnect-secret-key-2025',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: false,
        maxAge: 24 * 60 * 60 * 1000
    }
}));

// ─── MongoDB Connection ───────────────────────────────────────────────────────

mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/playConnect')
    .then(() => console.log('Connected to MongoDB'))
    .catch(err => console.error('MongoDB connection error:', err));

// ─── Schemas ──────────────────────────────────────────────────────────────────

const userSchema = new mongoose.Schema({
    full_name:  { type: String, required: true },
    email:      { type: String, required: true, unique: true },
    password:   { type: String, required: true },
    phone:      { type: String },
    user_type:  { type: String, enum: ['player', 'organizer'], required: true },
    profile:    { type: mongoose.Schema.Types.Mixed, default: {} },
    created_at: { type: Date, default: Date.now }
});

userSchema.index({ user_type: 1, created_at: -1 });

const registrationSchema = new mongoose.Schema({
    player_id:         { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    registration_date: { type: Date, default: Date.now },
    status:            { type: String, default: 'confirmed' }
});

const eventSchema = new mongoose.Schema({
    organizer_id:          { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    event_name:            { type: String, required: true },
    event_type:            { type: String },
    sport:                 { type: String },
    description:           { type: String },
    location:              { type: String },
    event_date:            { type: Date },
    event_end_date:        { type: Date },
    event_time:            { type: String },
    registration_deadline: { type: Date },
    max_participants:      { type: Number },
    current_participants:  { type: Number, default: 0 },
    requirements:          { type: String },
    prizes:                { type: String },
    tags:                  [{ type: String }],
    shard_partition:       { type: String, default: 'general' },
    status:                { type: String, default: 'upcoming' },
    registrations:         [registrationSchema],
    created_at:            { type: Date, default: Date.now }
}, {
    shardKey: { shard_partition: 1 }
});

eventSchema.index({ sport: 1, event_date: 1 });
eventSchema.index({ organizer_id: 1, status: 1 });
eventSchema.index({ 'registrations.player_id': 1 });
eventSchema.index({ shard_partition: 1, _id: 1 });

const User  = mongoose.model('User', userSchema);
const Event = mongoose.model('Event', eventSchema);

// ─── Upload Directory ─────────────────────────────────────────────────────────

const uploadDir = path.join(__dirname, 'public', 'uploads', 'profiles');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

// ─── Auth Middleware ──────────────────────────────────────────────────────────

function isAuthenticated(req, res, next) {
    if (req.session.userId) return next();
    res.status(401).json({ error: 'Not authenticated' });
}

// ─── Signup ───────────────────────────────────────────────────────────────────

app.post('/api/signup', async (req, res) => {
    const { user_type, full_name, email, password, confirm_password, phone } = req.body;

    if (password !== confirm_password) {
        return res.status(400).json({ error: 'Passwords do not match' });
    }

    try {
        const existing = await User.findOne({ email });
        if (existing) {
            return res.status(400).json({ error: 'Email already exists' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const user = await User.create({
            full_name,
            email,
            password: hashedPassword,
            phone,
            user_type
        });

        req.session.userId   = user._id.toString();
        req.session.userType = user_type;
        req.session.fullName = full_name;
        req.session.email    = email;

        res.json({
            success: true,
            message: 'Registration successful',
            userType: user_type,
            redirect: user_type === 'player' ? '/player-dashboard.html' : '/organizer-dashboard.html'
        });
    } catch (err) {
        console.error('Signup error:', err);
        res.status(500).json({ error: 'Registration failed' });
    }
});

// ─── Login ────────────────────────────────────────────────────────────────────

app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;

    try {
        const user = await User.findOne({ email });
        if (!user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const passwordMatch = await bcrypt.compare(password, user.password);
        if (!passwordMatch) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        req.session.userId   = user._id.toString();
        req.session.userType = user.user_type;
        req.session.fullName = user.full_name;
        req.session.email    = user.email;

        res.json({
            success: true,
            message: 'Login successful',
            userType: user.user_type,
            redirect: user.user_type === 'player' ? '/player-dashboard.html' : '/organizer-dashboard.html'
        });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

// ─── Get Session User ─────────────────────────────────────────────────────────

app.get('/api/user', isAuthenticated, (req, res) => {
    res.json({
        userId:   req.session.userId,
        userType: req.session.userType,
        fullName: req.session.fullName,
        email:    req.session.email
    });
});

// ─── Change Password ──────────────────────────────────────────────────────────

app.post('/api/change-password', isAuthenticated, async (req, res) => {
    const { current_password, new_password } = req.body;

    try {
        const user = await User.findById(req.session.userId);
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        const passwordMatch = await bcrypt.compare(current_password, user.password);
        if (!passwordMatch) {
            return res.status(401).json({ error: 'Current password is incorrect' });
        }

        user.password = await bcrypt.hash(new_password, 10);
        await user.save();

        res.json({ success: true, message: 'Password changed successfully' });
    } catch (err) {
        console.error('Change password error:', err);
        res.status(500).json({ error: 'Failed to update password' });
    }
});

// ─── Logout ───────────────────────────────────────────────────────────────────

app.post('/api/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error('Logout error:', err);
            return res.status(500).json({ error: 'Logout failed' });
        }
        res.json({ success: true, message: 'Logged out successfully' });
    });
});

// ─── Player Profile GET ───────────────────────────────────────────────────────

app.get('/api/player-profile', isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId).select('-password');
        if (!user) {
            return res.status(404).json({ error: 'Profile not found' });
        }

        res.json({
            full_name:       user.full_name,
            email:           user.email,
            phone:           user.phone,
            profile_picture: user.profile.profile_picture || null,
            age:             user.profile.age || null,
            location:        user.profile.location || null,
            sports:          user.profile.sports || null,
            skill_level:     user.profile.skill_level || null,
            bio:             user.profile.bio || null,
            achievements:    user.profile.achievements || null,
            availability:    user.profile.availability || null
        });
    } catch (err) {
        console.error('Get player profile error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

// ─── Player Profile POST ──────────────────────────────────────────────────────

app.post('/api/player-profile', isAuthenticated, async (req, res) => {
    const { full_name, age, location, sports, skill_level, bio, achievements, availability } = req.body;
    const userId = req.session.userId;

    let profilePicture = null;

    if (req.files && req.files.profile_picture) {
        const file     = req.files.profile_picture;
        const ext      = path.extname(file.name);
        const filename = `player_${userId}_${Date.now()}${ext}`;
        const uploadPath = path.join(uploadDir, filename);

        file.mv(uploadPath, (err) => {
            if (err) console.error('File upload error:', err);
        });

        profilePicture = `uploads/profiles/${filename}`;
    }

    try {
        const update = {
            full_name,
            'profile.age':          age,
            'profile.location':     location,
            'profile.sports':       sports,
            'profile.skill_level':  skill_level,
            'profile.bio':          bio,
            'profile.achievements': achievements,
            'profile.availability': availability,
            'profile.updated_at':   new Date()
        };

        if (profilePicture) {
            update['profile.profile_picture'] = profilePicture;
        }

        await User.findByIdAndUpdate(userId, { $set: update });

        req.session.fullName = full_name;
        res.json({ success: true, message: 'Profile updated successfully' });
    } catch (err) {
        console.error('Player profile update error:', err);
        res.status(500).json({ error: 'Profile update failed' });
    }
});

// ─── Organizer Profile GET ────────────────────────────────────────────────────

app.get('/api/organizer-profile', isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId).select('-password');
        if (!user) {
            return res.status(404).json({ error: 'Profile not found' });
        }

        res.json({
            full_name:         user.full_name,
            email:             user.email,
            phone:             user.phone,
            profile_picture:   user.profile.profile_picture   || null,
            organization_name: user.profile.organization_name || null,
            contact_person:    user.profile.contact_person    || null,
            location:          user.profile.location          || null,
            event_types:       user.profile.event_types       || null,
            description:       user.profile.description       || null,
            website:           user.profile.website           || null,
            experience_years:  user.profile.experience_years  || null,
            past_events:       user.profile.past_events       || null,
            facilities:        user.profile.facilities        || null
        });
    } catch (err) {
        console.error('Get organizer profile error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

// ─── Organizer Profile POST ───────────────────────────────────────────────────

app.post('/api/organizer-profile', isAuthenticated, async (req, res) => {
    const {
        organization_name, contact_person, location, event_types,
        description, website, experience_years, past_events, facilities
    } = req.body;
    const userId = req.session.userId;

    let profilePicture = null;

    if (req.files && req.files.profile_picture) {
        const file     = req.files.profile_picture;
        const ext      = path.extname(file.name);
        const filename = `organizer_${userId}_${Date.now()}${ext}`;
        const uploadPath = path.join(uploadDir, filename);

        file.mv(uploadPath, (err) => {
            if (err) console.error('File upload error:', err);
        });

        profilePicture = `uploads/profiles/${filename}`;
    }

    try {
        const update = {
            'profile.organization_name': organization_name,
            'profile.contact_person':    contact_person,
            'profile.location':          location,
            'profile.event_types':       event_types,
            'profile.description':       description,
            'profile.website':           website,
            'profile.experience_years':  experience_years,
            'profile.past_events':       past_events,
            'profile.facilities':        facilities,
            'profile.updated_at':        new Date()
        };

        if (profilePicture) {
            update['profile.profile_picture'] = profilePicture;
        }

        await User.findByIdAndUpdate(userId, { $set: update });

        res.json({ success: true, message: 'Profile updated successfully' });
    } catch (err) {
        console.error('Organizer profile update error:', err);
        res.status(500).json({ error: 'Profile update failed' });
    }
});

// ─── Create Event ─────────────────────────────────────────────────────────────

app.post('/api/events', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Only organizers can post events' });
    }

    const {
        event_name, event_type, sport, description, location,
        event_date, event_end_date, event_time, registration_deadline, max_participants,
        requirements, prizes, tags
    } = req.body;

    const normalizedTags = Array.isArray(tags)
        ? tags
        : String(tags || '')
            .split(',')
            .map(t => t.trim())
            .filter(Boolean);

    try {
        const event = await Event.create({
            organizer_id:          req.session.userId,
            event_name,
            event_type,
            sport,
            description,
            location,
            event_date:            event_date            || null,
            event_end_date:        event_end_date        || null,
            event_time:            event_time            || null,
            registration_deadline: registration_deadline || null,
            max_participants:      max_participants      || null,
            requirements,
            prizes,
            tags: normalizedTags,
            shard_partition: (sport || 'general').toLowerCase()
        });

        res.json({
            success: true,
            message: 'Event posted successfully',
            eventId: event._id
        });
    } catch (err) {
        console.error('Create event error:', err);
        res.status(500).json({ error: 'Failed to create event' });
    }
});

// ─── Update Event (CRUD: Update) ────────────────────────────────────────────

app.put('/api/events/:id', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Access denied' });
    }

    const {
        event_name, event_type, sport, description, location,
        event_date, event_end_date, event_time, registration_deadline, max_participants,
        requirements, prizes, status, tags
    } = req.body;

    const normalizedTags = Array.isArray(tags)
        ? tags
        : String(tags || '')
            .split(',')
            .map(t => t.trim())
            .filter(Boolean);

    try {
        const update = {
            event_name,
            event_type,
            sport,
            description,
            location,
            event_date: event_date || null,
            event_end_date: event_end_date || null,
            event_time: event_time || null,
            registration_deadline: registration_deadline || null,
            max_participants: max_participants || null,
            requirements,
            prizes,
            status,
            tags: normalizedTags,
            shard_partition: (sport || 'general').toLowerCase()
        };

        const event = await Event.findOneAndUpdate(
            { _id: req.params.id, organizer_id: req.session.userId },
            { $set: update },
            { new: true, runValidators: true }
        );

        if (!event) {
            return res.status(404).json({ error: 'Event not found or access denied' });
        }

        res.json({ success: true, message: 'Event updated successfully', event });
    } catch (err) {
        console.error('Update event error:', err);
        res.status(500).json({ error: 'Failed to update event' });
    }
});

// ─── Get All Upcoming Events ──────────────────────────────────────────────────

app.get('/api/events', async (req, res) => {
    try {
        const events = await Event.find({ status: 'upcoming' })
            .sort({ event_date: 1 })
            .populate('organizer_id', 'full_name');

        const result = events.map(e => ({
            ...e.toObject(),
            organizer_name: e.organizer_id?.full_name || ''
        }));

        res.json({ events: result });
    } catch (err) {
        console.error('Get events error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

// ─── Get Organizer's Own Events ───────────────────────────────────────────────

app.get('/api/organizer/events', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Access denied' });
    }

    try {
        const events = await Event.find({ organizer_id: req.session.userId })
            .sort({ event_date: -1 });

        res.json({ events });
    } catch (err) {
        console.error('Get organizer events error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

// ─── Delete Event ─────────────────────────────────────────────────────────────

app.delete('/api/events/:id', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Access denied' });
    }

    try {
        const event = await Event.findOneAndDelete({
            _id:          req.params.id,
            organizer_id: req.session.userId
        });

        if (!event) {
            return res.status(404).json({ error: 'Event not found or access denied' });
        }

        res.json({ success: true, message: 'Event deleted successfully' });
    } catch (err) {
        console.error('Delete event error:', err);
        res.status(500).json({ error: 'Failed to delete event' });
    }
});

// ─── Register for Event ───────────────────────────────────────────────────────

app.post('/api/events/:id/register', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'player') {
        return res.status(403).json({ error: 'Only players can register for events' });
    }

    const playerId = req.session.userId;

    try {
        const event = await Event.findOne({ _id: req.params.id, status: 'upcoming' });

        if (!event) {
            return res.status(404).json({ error: 'Event not found or not available' });
        }

        if (event.max_participants && event.current_participants >= event.max_participants) {
            return res.status(400).json({ error: 'Event is full' });
        }

        const alreadyRegistered = event.registrations.some(
            r => r.player_id.toString() === playerId
        );

        if (alreadyRegistered) {
            return res.status(400).json({ error: 'Already registered for this event' });
        }

        const updated = await Event.findOneAndUpdate(
            {
                _id: req.params.id,
                status: 'upcoming',
                'registrations.player_id': { $ne: playerId }
            },
            {
                $push: { registrations: { player_id: playerId } },
                $inc: { current_participants: 1 }
            },
            { new: true }
        );

        if (!updated) {
            return res.status(400).json({ error: 'Registration failed or duplicate registration' });
        }

        res.json({ success: true, message: 'Successfully registered for event' });
    } catch (err) {
        console.error('Event register error:', err);
        res.status(500).json({ error: 'Registration failed' });
    }
});

// ─── Get Player's Registrations ───────────────────────────────────────────────

app.get('/api/player/registrations', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'player') {
        return res.status(403).json({ error: 'Access denied' });
    }

    const playerId = req.session.userId;

    try {
        const events = await Event.find({ 'registrations.player_id': playerId })
            .sort({ event_date: 1 })
            .populate('organizer_id', 'full_name');

        const registrations = events.map(e => {
            const reg = e.registrations.find(r => r.player_id.toString() === playerId);
            return {
                ...e.toObject(),
                organizer_name:        e.organizer_id?.full_name || '',
                registration_date:     reg?.registration_date,
                registration_status:   reg?.status
            };
        });

        res.json({ registrations });
    } catch (err) {
        console.error('Get player registrations error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

// ─── Cancel Registration ──────────────────────────────────────────────────────

app.delete('/api/events/:id/register', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'player') {
        return res.status(403).json({ error: 'Access denied' });
    }

    const playerId = req.session.userId;

    try {
        const event = await Event.findOneAndUpdate(
            {
                _id: req.params.id,
                'registrations.player_id': playerId
            },
            {
                $pull: { registrations: { player_id: playerId } },
                $inc: { current_participants: -1 }
            },
            { new: true }
        );

        if (!event) {
            return res.status(404).json({ error: 'Registration not found' });
        }

        if (event.current_participants < 0) {
            await Event.updateOne({ _id: event._id }, { $set: { current_participants: 0 } });
        }

        res.json({ success: true, message: 'Registration cancelled successfully' });
    } catch (err) {
        console.error('Cancel registration error:', err);
        res.status(500).json({ error: 'Failed to cancel registration' });
    }
});

// ─── Array Update Operators ──────────────────────────────────────────────────

app.patch('/api/events/:id/tags/add', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Access denied' });
    }

    const tags = Array.isArray(req.body.tags) ? req.body.tags : [];

    try {
        const event = await Event.findOneAndUpdate(
            { _id: req.params.id, organizer_id: req.session.userId },
            { $addToSet: { tags: { $each: tags } } },
            { new: true }
        );

        if (!event) {
            return res.status(404).json({ error: 'Event not found or access denied' });
        }

        res.json({ success: true, tags: event.tags });
    } catch (err) {
        console.error('Add tags error:', err);
        res.status(500).json({ error: 'Failed to add tags' });
    }
});

app.patch('/api/events/:id/tags/remove', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Access denied' });
    }

    const tags = Array.isArray(req.body.tags) ? req.body.tags : [];

    try {
        const event = await Event.findOneAndUpdate(
            { _id: req.params.id, organizer_id: req.session.userId },
            { $pull: { tags: { $in: tags } } },
            { new: true }
        );

        if (!event) {
            return res.status(404).json({ error: 'Event not found or access denied' });
        }

        res.json({ success: true, tags: event.tags });
    } catch (err) {
        console.error('Remove tags error:', err);
        res.status(500).json({ error: 'Failed to remove tags' });
    }
});

// ─── Nested Document Update ──────────────────────────────────────────────────

app.patch('/api/events/:id/registrations/:registrationId/status', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Access denied' });
    }

    const { status } = req.body;

    try {
        const result = await Event.findOneAndUpdate(
            {
                _id: req.params.id,
                organizer_id: req.session.userId,
                'registrations._id': req.params.registrationId
            },
            {
                $set: {
                    'registrations.$.status': status
                }
            },
            { new: true }
        );

        if (!result) {
            return res.status(404).json({ error: 'Registration not found or access denied' });
        }

        res.json({ success: true, message: 'Registration status updated' });
    } catch (err) {
        console.error('Update registration status error:', err);
        res.status(500).json({ error: 'Failed to update registration status' });
    }
});

// ─── Projection Examples ─────────────────────────────────────────────────────

app.get('/api/events/compact', async (req, res) => {
    try {
        const events = await Event.find({ status: 'upcoming' })
            .select('event_name sport event_date location current_participants max_participants tags')
            .sort({ event_date: 1 });

        res.json({ events });
    } catch (err) {
        console.error('Compact events error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

app.get('/api/users/compact', isAuthenticated, async (req, res) => {
    try {
        const users = await User.find()
            .select('full_name email user_type created_at profile.location profile.skill_level')
            .sort({ created_at: -1 });

        res.json({ users });
    } catch (err) {
        console.error('Compact users error:', err);
        res.status(500).json({ error: 'Database error' });
    }
});

// ─── Aggregation Examples ────────────────────────────────────────────────────

app.get('/api/analytics/events-by-sport', async (req, res) => {
    try {
        const data = await Event.aggregate([
            { $match: { status: 'upcoming' } },
            {
                $group: {
                    _id: '$sport',
                    total_events: { $sum: 1 },
                    total_participants: { $sum: '$current_participants' },
                    avg_capacity: { $avg: '$max_participants' }
                }
            },
            {
                $project: {
                    _id: 0,
                    sport: { $ifNull: ['$_id', 'unknown'] },
                    total_events: 1,
                    total_participants: 1,
                    avg_capacity: { $round: [{ $ifNull: ['$avg_capacity', 0] }, 2] }
                }
            },
            { $sort: { total_events: -1 } }
        ]);

        res.json({ analytics: data });
    } catch (err) {
        console.error('Events by sport aggregation error:', err);
        res.status(500).json({ error: 'Aggregation failed' });
    }
});

app.get('/api/analytics/organizer-summary', isAuthenticated, async (req, res) => {
    if (req.session.userType !== 'organizer') {
        return res.status(403).json({ error: 'Access denied' });
    }

    try {
        const summary = await Event.aggregate([
            {
                $match: {
                    organizer_id: new mongoose.Types.ObjectId(req.session.userId)
                }
            },
            {
                $group: {
                    _id: '$status',
                    total_events: { $sum: 1 },
                    total_registered: { $sum: '$current_participants' }
                }
            },
            {
                $project: {
                    _id: 0,
                    status: '$_id',
                    total_events: 1,
                    total_registered: 1
                }
            },
            { $sort: { total_events: -1 } }
        ]);

        res.json({ summary });
    } catch (err) {
        console.error('Organizer summary aggregation error:', err);
        res.status(500).json({ error: 'Aggregation failed' });
    }
});

// ─── Start Server ─────────────────────────────────────────────────────────────

app.listen(PORT, () => {
    console.log('PlayConnect server running on http://localhost:' + PORT);
    console.log('success');
});
