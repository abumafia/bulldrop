require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const cloudinary = require('cloudinary').v2;
const WebSocket = require('ws');
const wss = new WebSocket.Server({ noServer: true });
const app = express();

// Cloudinary configuration
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

// Helper function to upload to Cloudinary from buffer or base64
async function uploadToCloudinary(fileOrBase64) {
    return new Promise((resolve, reject) => {
        if (Buffer.isBuffer(fileOrBase64.buffer)) { // From multer file
            const uploadStream = cloudinary.uploader.upload_stream(
                { resource_type: 'auto' }, // Auto detect image or video
                (error, result) => {
                    if (error) reject(error);
                    else resolve(result.secure_url);
                }
            );
            uploadStream.end(fileOrBase64.buffer);
        } else if (typeof fileOrBase64 === 'string' && fileOrBase64.startsWith('data:')) { // Base64
            cloudinary.uploader.upload(fileOrBase64, { resource_type: 'auto' }, (error, result) => {
                if (error) reject(error);
                else resolve(result.secure_url);
            });
        } else {
            reject(new Error('Invalid upload data'));
        }
    });
}

// Security middleware
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
}));
app.use(cors({
    origin: true, // Hamma originlarga ruxsat (development uchun)
    credentials: true
}));
// Rate limiting
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // Limit each IP to 100 requests per windowMs
    message: { error: 'Too many requests, please try again later.' }
});
app.use('/api/', apiLimiter);
// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI, {
})
.then(() => console.log('✅ MongoDB connected'))
.catch(err => {
    console.error('❌ MongoDB connection error:', err);
    process.exit(1);
});
// WebSocket server
wss.on('connection', (ws) => {
    ws.on('message', async (message) => {
        const data = JSON.parse(message);
        
        if (data.type === 'view') {
            try {
                const content = await Content.findById(data.contentId);
                if (content) {
                    content.views += 1;
                    await content.save();
                    
                    // Barcha connected client'larga yangilangan view count yuborish
                    wss.clients.forEach((client) => {
                        if (client.readyState === WebSocket.OPEN) {
                            client.send(JSON.stringify({
                                type: 'viewUpdate',
                                contentId: data.contentId,
                                views: content.views
                            }));
                        }
                    });
                }
            } catch (error) {
                console.error('WebSocket view error:', error);
            }
        }
    });
});
// Schema Definitions (Inline as required)
const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        minlength: 3,
        maxlength: 30
    },
    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email']
    },
    password: {
        type: String,
        required: true,
        minlength: 6
    },
    role: {
        type: String,
        enum: ['user', 'admin'],
        default: 'user'
    },
    avatar: {
        type: String,
        default: 'https://api.dicebear.com/7.x/avataaars/svg?seed=' + Math.random()
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    bio: {
        type: String,
        default: '',
        maxlength: 200
    }
}, { timestamps: true });
// Schema ga view tracking qo'shish
const contentSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true,
        trim: true,
        minlength: 3,
        maxlength: 100
    },
    description: {
        type: String,
        required: true,
        maxlength: 1000
    },
    image: {
        type: String,
        required: false
    },
    video: {
        type: String,
        required: false
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    likes: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    }],
    views: {
        type: Number,
        default: 0
    },
    // Unique view tracking
    viewedBy: [{
        ip: String,
        userAgent: String,
        timestamp: Date
    }],
    // Daily views tracking
    dailyViews: [{
        date: String, // YYYY-MM-DD format
        count: Number
    }],
    tags: [{
        type: String,
        maxlength: 20
    }]
}, { timestamps: true });
// Indexes for better performance
contentSchema.index({ createdAt: -1 });
contentSchema.index({ likes: -1 });
contentSchema.index({ createdBy: 1 });
// Gaming Schema Definitions
const gameSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true,
        unique: true
    },
    description: {
        type: String,
        required: true
    },
    genre: [{
        type: String,
        enum: ['FPS', 'Tactical', 'RPG', 'MOBA', 'MMO', 'Battle Royale', 'Strategy', 'Sports', 'Racing', 'Indie']
    }],
    platform: [{
        type: String,
        enum: ['PC', 'PlayStation', 'Xbox', 'Nintendo', 'Mobile']
    }],
    coverImage: {
        type: String,
        required: true
    },
    rating: {
        type: Number,
        min: 0,
        max: 5,
        default: 0
    },
    releaseDate: Date,
    developer: String,
    publisher: String,
    activePlayers: {
        type: Number,
        default: 0
    }
}, { timestamps: true });
const userGameStatsSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    game: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Game',
        required: true
    },
    playTime: {
        type: Number, // in hours
        default: 0
    },
    level: {
        type: Number,
        default: 1
    },
    rank: {
        type: String,
        enum: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster', 'Challenger'],
        default: 'Bronze'
    },
    wins: {
        type: Number,
        default: 0
    },
    losses: {
        type: Number,
        default: 0
    },
    kills: {
        type: Number,
        default: 0
    },
    deaths: {
        type: Number,
        default: 0
    },
    assists: {
        type: Number,
        default: 0
    },
    achievements: [{
        name: String,
        description: String,
        icon: String,
        unlockedAt: Date
    }],
    recentMatches: [{
        result: {
            type: String,
            enum: ['win', 'loss', 'draw']
        },
        score: String,
        duration: Number, // in minutes
        date: Date
    }],
    favoriteHeroes: [{
        name: String,
        playTime: Number,
        winRate: Number
    }],
    stats: mongoose.Schema.Types.Mixed // Flexible stats for different games
}, { timestamps: true });
const clanSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        unique: true
    },
    tag: {
        type: String,
        required: true,
        maxlength: 4
    },
    description: {
        type: String,
        required: true
    },
    founder: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    members: [{
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },
        role: {
            type: String,
            enum: ['Leader', 'Officer', 'Member', 'Recruit'],
            default: 'Recruit'
        },
        joinedAt: Date
    }],
    // yoki qisqaroq:
    games: [String],
    logo: { type: String, default: '' },           // yoki default rasm: 'https://example.com/default-clan-logo.png'
    banner: { type: String, default: '' },
    discordLink: String,
    website: String,
    requirements: {
        minRank: String,
        minLevel: Number,
        minAge: Number
    },
    stats: {
        totalWins: { type: Number, default: 0 },
        totalMembers: { type: Number, default: 1 },
        winRate: { type: Number, default: 0 }
    }
}, { timestamps: true });
const tournamentSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true
    },
    game: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Game',
        required: true
    },
    description: {
        type: String,
        required: true
    },
    organizer: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    type: {
        type: String,
        enum: ['1v1', '2v2', '3v3', '5v5', 'Battle Royale', 'Free For All'],
        required: true
    },
    format: {
        type: String,
        enum: ['Single Elimination', 'Double Elimination', 'Round Robin', 'Swiss'],
        required: true
    },
    platform: {
        type: String,
        enum: ['PC', 'PlayStation', 'Xbox', 'Nintendo Switch', 'Cross-Platform', 'Mobile'],
        default: 'PC'
    },
    prizePool: {
        type: Number,
        default: 0
    },
    entryFee: {
        type: Number,
        default: 0
    },
    maxParticipants: {
        type: Number,
        required: true
    },
    currentParticipants: {
        type: Number,
        default: 0
    },
    startDate: {
        type: Date,
        required: true
    },
    endDate: Date,
    rules: [String],
    participants: [{
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },
        team: String,
        registeredAt: Date,
        status: {
            type: String,
            enum: ['registered', 'checked-in', 'eliminated', 'winner'],
            default: 'registered'
        }
    }],
    brackets: mongoose.Schema.Types.Mixed,
    streamUrl: String,
    status: {
        type: String,
        enum: ['upcoming', 'ongoing', 'finished', 'cancelled'],
        default: 'upcoming'
    }
}, { timestamps: true });
const streamingSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    title: {
        type: String,
        required: true
    },
    game: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Game',
        required: true
    },
    streamUrl: {
        type: String,
        required: true
    },
    thumbnail: String,
    viewers: {
        type: Number,
        default: 0
    },
    isLive: {
        type: Boolean,
        default: false
    },
    startedAt: Date,
    tags: [String],
    chatEnabled: {
        type: Boolean,
        default: true
    }
}, { timestamps: true });
const achievementSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        unique: true
    },
    description: String,
    icon: {
        type: String,
        required: true
    },
    points: {
        type: Number,
        default: 10
    },
    rarity: {
        type: String,
        enum: ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'],
        default: 'Common'
    },
    game: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Game'
    },
    requirements: mongoose.Schema.Types.Mixed,
    unlockedBy: [{
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },
        unlockedAt: Date
    }]
}, { timestamps: true });
// server.js ga qo'shamiz (userSchema dan keyin)
// User schema ga gaming fields qo'shamiz
userSchema.add({
    gamingProfile: {
        displayName: String,
        title: {
            type: String,
            default: 'Rookie'
        },
        level: {
            type: Number,
            default: 1
        },
        experience: {
            type: Number,
            default: 0
        },
        preferredGames: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Game'
        }],
        streamingSettings: {
            twitchUrl: String,
            youtubeUrl: String,
            streamKey: String
        },
        privacySettings: {
            showOnlineStatus: { type: Boolean, default: true },
            showRecentGames: { type: Boolean, default: true },
            showStats: { type: Boolean, default: true }
        }
    },
    achievementsCount: {
        type: Number,
        default: 0
    },
    totalPlayTime: {
        type: Number, // hours
        default: 0
    },
    isStreaming: {
        type: Boolean,
        default: false
    }
});
// Match History Schema qo'shamiz
const matchHistorySchema = new mongoose.Schema({
    players: [{
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },
        team: String,
        score: Number,
        kills: Number,
        deaths: Number,
        assists: Number
    }],
    game: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Game',
        required: true
    },
    matchType: {
        type: String,
        enum: ['Ranked', 'Casual', 'Tournament', 'Custom', 'Scrim']
    },
    duration: Number, // minutes
    result: {
        type: String,
        enum: ['win', 'loss', 'draw']
    },
    winningTeam: String,
    map: String,
    recordedAt: {
        type: Date,
        default: Date.now
    },
    tournament: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Tournament'
    },
    replayUrl: String,
    stats: mongoose.Schema.Types.Mixed
}, { timestamps: true });
const MatchHistory = mongoose.model('MatchHistory', matchHistorySchema);
// Clan Invitation Schema
const clanInvitationSchema = new mongoose.Schema({
    clan: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Clan',
        required: true
    },
    invitedUser: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    invitedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    status: {
        type: String,
        enum: ['pending', 'accepted', 'declined', 'expired'],
        default: 'pending'
    },
    message: String,
    expiresAt: {
        type: Date,
        default: () => new Date(+new Date() + 7*24*60*60*1000) // 7 days
    }
}, { timestamps: true });
const ClanInvitation = mongoose.model('ClanInvitation', clanInvitationSchema);
// Friend System Schema
const friendSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    friend: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    status: {
        type: String,
        enum: ['pending', 'accepted', 'blocked'],
        default: 'pending'
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});
friendSchema.index({ user: 1, friend: 1 }, { unique: true });
const Friend = mongoose.model('Friend', friendSchema);
// Notification Schema
const notificationSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    type: {
        type: String,
        enum: ['friend_request', 'clan_invite', 'tournament_invite', 'match_result', 'achievement', 'system', 'message'],
        required: true
    },
    title: {
        type: String,
        required: true
    },
    message: {
        type: String,
        required: true
    },
    data: mongoose.Schema.Types.Mixed,
    read: {
        type: Boolean,
        default: false
    },
    actionUrl: String,
    expiresAt: Date
}, { timestamps: true });
const Notification = mongoose.model('Notification', notificationSchema);
// Chat Message Schema
const chatMessageSchema = new mongoose.Schema({
    sender: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    receiver: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },
    clan: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Clan'
    },
    message: {
        type: String,
        required: true
    },
    type: {
        type: String,
        enum: ['private', 'clan', 'global'],
        default: 'private'
    },
    attachments: [{
        type: String,
        url: String,
        filename: String
    }],
    read: {
        type: Boolean,
        default: false
    }
}, { timestamps: true });
const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
// Models
const Game = mongoose.model('Game', gameSchema);
const UserGameStats = mongoose.model('UserGameStats', userGameStatsSchema);
const Clan = mongoose.model('Clan', clanSchema);
const Tournament = mongoose.model('Tournament', tournamentSchema);
const Streaming = mongoose.model('Streaming', streamingSchema);
const Achievement = mongoose.model('Achievement', achievementSchema);
// Models
const User = mongoose.model('User', userSchema);
const Content = mongoose.model('Content', contentSchema);
// Server ishga tushganda schema'ni yangilash uchun
mongoose.connection.once('open', async () => {
    try {
        await Tournament.updateMany(
            { platform: { $exists: false } },
            { $set: { platform: 'PC' } }
        );
        console.log('✅ Tournament platform field updated');
    } catch (error) {
        console.error('Error updating tournament platform:', error);
    }
});
// Authentication Middleware (Inline)
const authenticateToken = async (req, res, next) => {
    try {
        const authHeader = req.headers['authorization'];
        const token = authHeader && authHeader.split(' ')[1];
       
        if (!token) {
            return res.status(401).json({ error: 'Access token required' });
        }
        jwt.verify(token, process.env.JWT_SECRET, async (err, user) => {
            if (err) {
                return res.status(403).json({ error: 'Invalid or expired token' });
            }
           
            const foundUser = await User.findById(user.id).select('-password');
            if (!foundUser) {
                return res.status(404).json({ error: 'User not found' });
            }
           
            req.user = foundUser;
            next();
        });
    } catch (error) {
        res.status(500).json({ error: 'Authentication failed' });
    }
};
// Admin Middleware (Inline)
const requireAdmin = (req, res, next) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Admin access required' });
    }
    next();
};
// File upload setup
const storage = multer.memoryStorage();
const upload = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
            cb(null, true);
        } else {
            cb(new Error('Only image and video files are allowed'));
        }
    }
});
// Helper function to generate JWT
const generateToken = (user) => {
    return jwt.sign(
        {
            id: user._id,
            username: user.username,
            email: user.email,
            role: user.role
        },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
    );
};
// API Routes
// Register
app.post('/api/register', async (req, res) => {
    try {
        const { username, email, password } = req.body;
       
        // Validation
        if (!username || !email || !password) {
            return res.status(400).json({ error: 'All fields are required' });
        }
       
        if (password.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters' });
        }
       
        // Check if user exists
        const existingUser = await User.findOne({
            $or: [{ email }, { username }]
        });
       
        if (existingUser) {
            return res.status(409).json({
                error: existingUser.email === email
                    ? 'Email already registered'
                    : 'Username already taken'
            });
        }
       
        // Hash password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);
       
        // Create user
        const user = new User({
            username,
            email,
            password: hashedPassword,
            avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${username}`
        });
       
        await user.save();
        // Birinchi yaratilgan user → admin qilamiz
        const totalUsers = await User.countDocuments();
        if (totalUsers === 1) {
            user.role = 'admin';
            await user.save();
            console.log('Birinchi user admin qilindi:', username);
        }
       
        // Generate token
        const token = generateToken(user);
       
        res.status(201).json({
            message: 'Registration successful',
            token,
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                role: user.role,
                avatar: user.avatar
            }
        });
       
    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ error: 'Registration failed' });
    }
});
// Login
app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
       
        if (!email || !password) {
            return res.status(400).json({ error: 'Email and password required' });
        }
       
        // Find user
        const user = await User.findOne({ email: email.toLowerCase() });
        if (!user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
       
        // Check password
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
       
        // Generate token
        const token = generateToken(user);
       
        res.json({
            message: 'Login successful',
            token,
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                role: user.role,
                avatar: user.avatar
            }
        });
       
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ error: 'Login failed' });
    }
});
// Get current user
app.get('/api/me', authenticateToken, async (req, res) => {
    try {
        res.json({
            user: req.user
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch user data' });
    }
});
// Create content
app.post('/api/content', authenticateToken, upload.single('media'), async (req, res) => {
    try {
        const { title, description, tags } = req.body;
       
        if (!title || !description) {
            return res.status(400).json({ error: 'Title and description are required' });
        }
       
        let imageUrl = null;
        let videoUrl = null;
       
        if (req.file) {
            const url = await uploadToCloudinary(req.file);
            if (req.file.mimetype.startsWith('video/')) {
                videoUrl = url;
            } else {
                imageUrl = url;
            }
        } else if (req.body.image) {
            if (req.body.image.startsWith('data:')) {
                const url = await uploadToCloudinary(req.body.image);
                // Assume base64 is image unless specified, but auto detects
                imageUrl = url;
            } else {
                imageUrl = req.body.image; // External URL
            }
        }
       
        if (!imageUrl && !videoUrl) {
            return res.status(400).json({ error: 'Image or video is required' });
        }
       
        const content = new Content({
            title,
            description,
            image: imageUrl,
            video: videoUrl,
            createdBy: req.user._id,
            tags: tags ? tags.split(',').map(tag => tag.trim()) : []
        });
       
        await content.save();
       
        // Populate creator info
        await content.populate('createdBy', 'username avatar');
       
        res.status(201).json({
            message: 'Content created successfully',
            content
        });
       
    } catch (error) {
        console.error('Content creation error:', error);
        res.status(500).json({ error: 'Failed to create content' });
    }
});
// Get all content with pagination and filtering
app.get('/api/content', async (req, res) => {
    try {
        const { page = 1, limit = 10, sort = 'createdAt', order = 'desc', tag } = req.query;
        const skip = (page - 1) * limit;
       
        const query = {};
        if (tag) {
            query.tags = tag;
        }
       
        const sortOrder = order === 'desc' ? -1 : 1;
        const sortOptions = { [sort]: sortOrder };
       
        const contents = await Content.find(query)
            .populate('createdBy', 'username avatar')
            .sort(sortOptions)
            .skip(skip)
            .limit(parseInt(limit));
           
        const total = await Content.countDocuments(query);
       
        res.json({
            contents,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
       
    } catch (error) {
        console.error('Content fetch error:', error);
        res.status(500).json({ error: 'Failed to fetch content' });
    }
});
// Delete content (admin only)
app.delete('/api/content/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const content = await Content.findById(req.params.id);
       
        if (!content) {
            return res.status(404).json({ error: 'Content not found' });
        }
       
        await content.deleteOne();
       
        res.json({
            message: 'Content deleted successfully'
        });
       
    } catch (error) {
        console.error('Content deletion error:', error);
        res.status(500).json({ error: 'Failed to delete content' });
    }
});
// Additional endpoints for full functionality
// Like/unlike content
app.post('/api/content/:id/like', authenticateToken, async (req, res) => {
    try {
        const content = await Content.findById(req.params.id);
       
        if (!content) {
            return res.status(404).json({ error: 'Content not found' });
        }
       
        const userId = req.user._id;
        const likeIndex = content.likes.indexOf(userId);
       
        if (likeIndex === -1) {
            content.likes.push(userId);
        } else {
            content.likes.splice(likeIndex, 1);
        }
       
        await content.save();
       
        res.json({
            liked: likeIndex === -1,
            likesCount: content.likes.length
        });
       
    } catch (error) {
        console.error('Like error:', error);
        res.status(500).json({ error: 'Failed to update like' });
    }
});
// Update user profile
app.put('/api/profile', authenticateToken, upload.single('avatar'), async (req, res) => {
    try {
        const { username, bio } = req.body;
        let avatar = req.body.avatar;
       
        const updates = {};
        if (username && username !== req.user.username) {
            // Check if username is available
            const existingUser = await User.findOne({ username });
            if (existingUser) {
                return res.status(409).json({ error: 'Username already taken' });
            }
            updates.username = username;
        }
       
        if (bio !== undefined) updates.bio = bio;
       
        if (req.file) {
            avatar = await uploadToCloudinary(req.file);
        } else if (avatar && avatar.startsWith('data:')) {
            avatar = await uploadToCloudinary(avatar);
        }
       
        if (avatar) updates.avatar = avatar;
       
        const user = await User.findByIdAndUpdate(
            req.user._id,
            updates,
            { new: true, runValidators: true }
        ).select('-password');
       
        res.json({
            message: 'Profile updated successfully',
            user
        });
       
    } catch (error) {
        console.error('Profile update error:', error);
        res.status(500).json({ error: 'Failed to update profile' });
    }
});
// Increment views
app.post('/api/content/:id/view', async (req, res) => {
    try {
        const content = await Content.findById(req.params.id);
       
        if (!content) {
            return res.status(404).json({ error: 'Content not found' });
        }
       
        content.views += 1;
        await content.save();
       
        res.json({ views: content.views });
       
    } catch (error) {
        console.error('View increment error:', error);
        res.status(500).json({ error: 'Failed to update views' });
    }
});
// Check username availability
app.get('/api/check-username', async (req, res) => {
    try {
        const { username } = req.query;
       
        if (!username) {
            return res.status(400).json({ error: 'Username is required' });
        }
       
        const existingUser = await User.findOne({ username });
       
        res.json({
            available: !existingUser,
            username
        });
       
    } catch (error) {
        res.status(500).json({ error: 'Failed to check username' });
    }
});
// Get user stats
app.get('/api/user/stats', authenticateToken, async (req, res) => {
    try {
        const userId = req.user._id;
       
        const postCount = await Content.countDocuments({ createdBy: userId });
        const userContent = await Content.find({ createdBy: userId });
       
        const totalLikes = userContent.reduce((sum, content) => sum + content.likes.length, 0);
        const totalViews = userContent.reduce((sum, content) => sum + content.views, 0);
       
        // Today's stats (simplified - in production, use proper date filtering)
        const today = new Date();
        today.setHours(0, 0, 0, 0);
       
        const todayContent = userContent.filter(content =>
            new Date(content.createdAt) >= today
        );
       
        const todayViews = todayContent.reduce((sum, content) => sum + content.views, 0);
        const todayLikes = todayContent.reduce((sum, content) => sum + content.likes.length, 0);
       
        res.json({
            posts: postCount,
            likes: totalLikes,
            views: totalViews,
            todayViews,
            todayLikes,
            weekShares: Math.floor(totalViews * 0.1), // Simulated shares
            followers: Math.floor(postCount * 2.5) // Simulated followers
        });
       
    } catch (error) {
        console.error('Stats error:', error);
        res.status(500).json({ error: 'Failed to fetch stats' });
    }
});
// Get user's content
app.get('/api/user/content', authenticateToken, async (req, res) => {
    try {
        const userId = req.user._id;
        const { page = 1, limit = 20 } = req.query;
        const skip = (page - 1) * limit;
       
        const contents = await Content.find({ createdBy: userId })
            .populate('createdBy', 'username avatar')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(parseInt(limit));
           
        const total = await Content.countDocuments({ createdBy: userId });
       
        res.json({
            contents,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
       
    } catch (error) {
        console.error('User content error:', error);
        res.status(500).json({ error: 'Failed to fetch user content' });
    }
});
// Get following content
app.get('/api/following/content', authenticateToken, async (req, res) => {
    try {
        // In production, you would have a following system
        // For MVP, return trending content
        const contents = await Content.find()
            .populate('createdBy', 'username avatar')
            .sort({ likes: -1 })
            .limit(12);
           
        res.json(contents);
       
    } catch (error) {
        console.error('Following content error:', error);
        res.status(500).json({ error: 'Failed to fetch following content' });
    }
});
// Admin Middleware already defined earlier; duplicate removed.
// Admin endpoints
// Get admin stats
app.get('/api/admin/stats', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const userCount = await User.countDocuments();
        const contentCount = await Content.countDocuments();
        const today = new Date();
        today.setHours(0, 0, 0, 0);
       
        const newUsersToday = await User.countDocuments({ createdAt: { $gte: today } });
        const newContentToday = await Content.countDocuments({ createdAt: { $gte: today } });
       
        // Calculate total likes
        const allContent = await Content.find();
        const totalLikes = allContent.reduce((sum, content) => sum + content.likes.length, 0);
       
        res.json({
            userCount,
            contentCount,
            newUsersToday,
            newContentToday,
            totalLikes,
            pendingReports: 0, // In production, implement reports system
            urgentReports: 0
        });
       
    } catch (error) {
        console.error('Admin stats error:', error);
        res.status(500).json({ error: 'Failed to fetch admin stats' });
    }
});
// Get users with pagination
app.get('/api/admin/users', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { page = 1, limit = 10, search = '', filter = 'all', sort = 'newest' } = req.query;
        const skip = (page - 1) * limit;
       
        let query = {};
       
        // Search functionality
        if (search) {
            query.$or = [
                { username: { $regex: search, $options: 'i' } },
                { email: { $regex: search, $options: 'i' } }
            ];
        }
       
        // Filter functionality
        if (filter === 'admin') {
            query.role = 'admin';
        } else if (filter === 'active') {
            query.status = 'active';
        } else if (filter === 'inactive') {
            query.status = 'inactive';
        } else if (filter === 'suspended') {
            query.status = 'suspended';
        }
       
        // Sort functionality
        let sortOptions = {};
        switch (sort) {
            case 'oldest':
                sortOptions = { createdAt: 1 };
                break;
            case 'name':
                sortOptions = { username: 1 };
                break;
            case 'posts':
                // In production, you would need to join with posts count
                sortOptions = { createdAt: -1 };
                break;
            default:
                sortOptions = { createdAt: -1 };
        }
       
        const users = await User.find(query)
            .select('-password')
            .sort(sortOptions)
            .skip(skip)
            .limit(parseInt(limit));
           
        // Get post counts for each user
        const usersWithStats = await Promise.all(users.map(async (user) => {
            const postCount = await Content.countDocuments({ createdBy: user._id });
            return {
                ...user.toObject(),
                postCount
            };
        }));
       
        const total = await User.countDocuments(query);
       
        res.json({
            users: usersWithStats,
            total,
            page: parseInt(page),
            pages: Math.ceil(total / limit)
        });
       
    } catch (error) {
        console.error('Admin users error:', error);
        res.status(500).json({ error: 'Failed to fetch users' });
    }
});
// Get user by ID
app.get('/api/admin/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const user = await User.findById(req.params.id).select('-password');
       
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }
       
        const postCount = await Content.countDocuments({ createdBy: user._id });
        const userContent = await Content.find({ createdBy: user._id });
        const likeCount = userContent.reduce((sum, content) => sum + content.likes.length, 0);
       
        res.json({
            ...user.toObject(),
            postCount,
            likeCount
        });
       
    } catch (error) {
        console.error('Admin user error:', error);
        res.status(500).json({ error: 'Failed to fetch user' });
    }
});
// Update user (admin only)
app.put('/api/admin/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { username, email, role, status } = req.body;
       
        const user = await User.findById(req.params.id);
       
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }
       
        // Check if username is taken by another user
        if (username && username !== user.username) {
            const existingUser = await User.findOne({ username });
            if (existingUser) {
                return res.status(409).json({ error: 'Username already taken' });
            }
            user.username = username;
        }
       
        if (email) user.email = email;
        if (role) user.role = role;
        if (status) user.status = status;
       
        await user.save();
       
        res.json({
            message: 'User updated successfully',
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                role: user.role,
                status: user.status
            }
        });
       
    } catch (error) {
        console.error('Admin update user error:', error);
        res.status(500).json({ error: 'Failed to update user' });
    }
});
// Delete user (admin only)
app.delete('/api/admin/users/:id', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
       
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }
       
        // Prevent deleting yourself
        if (user._id.toString() === req.user._id.toString()) {
            return res.status(400).json({ error: 'Cannot delete your own account' });
        }
       
        // Delete user's content
        await Content.deleteMany({ createdBy: user._id });
       
        // Delete user
        await user.deleteOne();
       
        res.json({
            message: 'User and all their content deleted successfully'
        });
       
    } catch (error) {
        console.error('Admin delete user error:', error);
        res.status(500).json({ error: 'Failed to delete user' });
    }
});
// Bulk user actions
app.post('/api/admin/users/bulk', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { userIds, action } = req.body;
       
        if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
            return res.status(400).json({ error: 'No users selected' });
        }
       
        if (!action) {
            return res.status(400).json({ error: 'No action specified' });
        }
       
        let update = {};
        let message = '';
       
        switch (action) {
            case 'activate':
                update = { status: 'active' };
                message = 'Users activated successfully';
                break;
            case 'suspend':
                update = { status: 'suspended' };
                message = 'Users suspended successfully';
                break;
            case 'make_admin':
                update = { role: 'admin' };
                message = 'Users promoted to admin successfully';
                break;
            case 'remove_admin':
                update = { role: 'user' };
                message = 'Users demoted from admin successfully';
                break;
            default:
                return res.status(400).json({ error: 'Invalid action' });
        }
       
        // Don't allow modifying yourself in bulk actions
        const filteredUserIds = userIds.filter(id => id !== req.user._id.toString());
       
        await User.updateMany(
            { _id: { $in: filteredUserIds } },
            update
        );
       
        res.json({ message });
       
    } catch (error) {
        console.error('Bulk action error:', error);
        res.status(500).json({ error: 'Failed to perform bulk action' });
    }
});
// Get content for admin
app.get('/api/admin/content', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { page = 1, limit = 10 } = req.query;
        const skip = (page - 1) * limit;
       
        const contents = await Content.find()
            .populate('createdBy', 'username avatar')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(parseInt(limit));
           
        const total = await Content.countDocuments();
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayCount = await Content.countDocuments({ createdAt: { $gte: today } });
       
        res.json({
            contents,
            total,
            today: todayCount,
            flagged: 0, // In production, implement flagged content system
            removed: await Content.countDocuments({ status: 'removed' })
        });
       
    } catch (error) {
        console.error('Admin content error:', error);
        res.status(500).json({ error: 'Failed to fetch content' });
    }
});
// Flag content for review
app.post('/api/admin/content/:id/flag', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const content = await Content.findById(req.params.id);
       
        if (!content) {
            return res.status(404).json({ error: 'Content not found' });
        }
       
        content.status = 'flagged';
        await content.save();
       
        res.json({
            message: 'Content flagged for review'
        });
       
    } catch (error) {
        console.error('Flag content error:', error);
        res.status(500).json({ error: 'Failed to flag content' });
    }
});
// Get admin activity log
app.get('/api/admin/activity', authenticateToken, requireAdmin, async (req, res) => {
    try {
        // In production, implement activity logging system
        // For now, return sample data
        const sampleActivities = [
            {
                adminName: 'Admin User',
                adminAvatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=admin',
                action: 'delete',
                target: 'User: john_doe',
                time: '2 hours ago',
                ip: '192.168.1.1'
            },
            {
                adminName: 'System',
                adminAvatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=system',
                action: 'create',
                target: 'Backup: system_001',
                time: '1 day ago',
                ip: '127.0.0.1'
            },
            {
                adminName: 'Moderator',
                adminAvatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=mod',
                action: 'edit',
                target: 'Content: sunset_photo',
                time: '3 days ago',
                ip: '10.0.0.1'
            }
        ];
       
        res.json(sampleActivities);
       
    } catch (error) {
        console.error('Admin activity error:', error);
        res.status(500).json({ error: 'Failed to fetch admin activity' });
    }
});
// Gaming API Endpoints
// Get all games
app.get('/api/games', async (req, res) => {
    try {
        const { page = 1, limit = 20, genre, platform, sort = 'popular' } = req.query;
        const skip = (page - 1) * limit;
       
        let query = {};
        if (genre) query.genre = genre;
        if (platform) query.platform = platform;
       
        let sortOptions = {};
        switch (sort) {
            case 'newest':
                sortOptions = { releaseDate: -1 };
                break;
            case 'rating':
                sortOptions = { rating: -1 };
                break;
            case 'popular':
                sortOptions = { activePlayers: -1 };
                break;
            default:
                sortOptions = { title: 1 };
        }
       
        const games = await Game.find(query)
            .sort(sortOptions)
            .skip(skip)
            .limit(parseInt(limit));
           
        const total = await Game.countDocuments(query);
       
        res.json({
            games,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
       
    } catch (error) {
        console.error('Get games error:', error);
        res.status(500).json({ error: 'Failed to fetch games' });
    }
});
// Get game details
app.get('/api/games/:id', async (req, res) => {
    try {
        const game = await Game.findById(req.params.id);
       
        if (!game) {
            return res.status(404).json({ error: 'Game not found' });
        }
       
        // Get top players for this game
        const topPlayers = await UserGameStats.find({ game: game._id })
            .populate('user', 'username avatar')
            .sort({ level: -1 })
            .limit(10);
           
        // Get active tournaments
        const activeTournaments = await Tournament.find({
            game: game._id,
            status: { $in: ['upcoming', 'ongoing'] }
        }).sort({ startDate: 1 }).limit(5);
       
        // Get live streams
        const liveStreams = await Streaming.find({
            game: game._id,
            isLive: true
        }).populate('user', 'username avatar').limit(5);
       
        res.json({
            game,
            topPlayers,
            activeTournaments,
            liveStreams
        });
       
    } catch (error) {
        console.error('Get game error:', error);
        res.status(500).json({ error: 'Failed to fetch game details' });
    }
});
// Get user gaming profile
app.get('/api/gaming/profile', authenticateToken, async (req, res) => {
    try {
        const userId = req.user._id;
       
        // Get user's game stats
        const gameStats = await UserGameStats.find({ user: userId })
            .populate('game', 'title coverImage genre')
            .sort({ playTime: -1 });
           
        // Get user's achievements
        const achievements = await Achievement.find({
            'unlockedBy.user': userId
        }).populate('game', 'title');
       
        // Get user's clans
        const clans = await Clan.find({
            'members.user': userId
        }).select('name tag logo stats');
       
        // Calculate total stats
        const totalStats = {
            totalGames: gameStats.length,
            totalPlayTime: gameStats.reduce((sum, stat) => sum + stat.playTime, 0),
            totalWins: gameStats.reduce((sum, stat) => sum + stat.wins, 0),
            totalAchievements: achievements.length,
            favoriteGame: gameStats[0]?.game || null,
            highestRank: gameStats.reduce((max, stat) => {
                const rankOrder = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster', 'Challenger'];
                return rankOrder.indexOf(stat.rank) > rankOrder.indexOf(max.rank) ? stat : max;
            }, { rank: 'Bronze' })
        };
       
        res.json({
            user: req.user,
            gameStats,
            achievements,
            clans,
            totalStats
        });
       
    } catch (error) {
        console.error('Gaming profile error:', error);
        res.status(500).json({ error: 'Failed to fetch gaming profile' });
    }
});
// Update game stats
app.post('/api/gaming/stats', authenticateToken, async (req, res) => {
    try {
        const { gameId, stats } = req.body;
       
        let gameStats = await UserGameStats.findOne({
            user: req.user._id,
            game: gameId
        });
       
        if (!gameStats) {
            gameStats = new UserGameStats({
                user: req.user._id,
                game: gameId,
                ...stats
            });
        } else {
            Object.keys(stats).forEach(key => {
                if (typeof stats[key] === 'number') {
                    gameStats[key] = (gameStats[key] || 0) + stats[key];
                } else {
                    gameStats[key] = stats[key];
                }
            });
           
            // Auto calculate rank based on level
            if (gameStats.level >= 50) gameStats.rank = 'Challenger';
            else if (gameStats.level >= 40) gameStats.rank = 'Grandmaster';
            else if (gameStats.level >= 30) gameStats.rank = 'Master';
            else if (gameStats.level >= 25) gameStats.rank = 'Diamond';
            else if (gameStats.level >= 20) gameStats.rank = 'Platinum';
            else if (gameStats.level >= 15) gameStats.rank = 'Gold';
            else if (gameStats.level >= 10) gameStats.rank = 'Silver';
        }
       
        await gameStats.save();
       
        // Check for new achievements
        const unlockedAchievements = await checkAchievements(req.user._id, gameId, stats);
       
        res.json({
            message: 'Game stats updated',
            gameStats,
            unlockedAchievements
        });
       
    } catch (error) {
        console.error('Update stats error:', error);
        res.status(500).json({ error: 'Failed to update game stats' });
    }
});
// Clan endpoints
app.get('/api/clans', async (req, res) => {
    try {
        const { page = 1, limit = 20, search = '', game = '' } = req.query;
        const skip = (page - 1) * limit;
       
        let query = {};
        if (search) {
            query.$or = [
                { name: { $regex: search, $options: 'i' } },
                { tag: { $regex: search, $options: 'i' } }
            ];
        }
        if (game) query.games = game;
       
        const clans = await Clan.find(query)
            .populate('founder', 'username avatar')
            .populate('games', 'title')
            .sort({ 'stats.totalMembers': -1 })
            .skip(skip)
            .limit(parseInt(limit));
           
        const total = await Clan.countDocuments(query);
       
        res.json({
            clans,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
       
    } catch (error) {
        console.error('Get clans error:', error);
        res.status(500).json({ error: 'Failed to fetch clans' });
    }
});
app.post('/api/clans', authenticateToken, upload.fields([{ name: 'logo' }, { name: 'banner' }]), async (req, res) => {
    try {
        const { name, tag, description, games, requirements, discordLink } = req.body;
       
        // Check if clan name or tag exists
        const existingClan = await Clan.findOne({
            $or: [{ name }, { tag: tag.toUpperCase() }]
        });
       
        if (existingClan) {
            return res.status(409).json({
                error: existingClan.name === name ? 'Clan name already exists' : 'Clan tag already exists'
            });
        }

        let logoUrl = '';
        let bannerUrl = '';

        // Logo upload
        if (req.files && req.files.logo && req.files.logo[0]) {
            logoUrl = await uploadToCloudinary(req.files.logo[0]);
        } 
        // Agar frontend base64 yuborgan bo'lsa (hozircha yo'q, lekin keyin qo'shsa bo'ladi)
        // else if (req.body.logo && req.body.logo.startsWith('data:')) {
        //     logoUrl = await uploadToCloudinary(req.body.logo);
        // }

        // Banner upload
        if (req.files && req.files.banner && req.files.banner[0]) {
            bannerUrl = await uploadToCloudinary(req.files.banner[0]);
        }

        const clan = new Clan({
            name,
            tag: tag.toUpperCase(),
            description,
            founder: req.user._id,
            games: games ? (Array.isArray(games) ? games : [games]) : [],
            requirements: requirements || {},
            discordLink: discordLink || undefined,
            logo: logoUrl,        // <<< BU YERGA QO'SHDIK
            banner: bannerUrl,    // <<< BU YERGA QO'SHDIK
            members: [{
                user: req.user._id,
                role: 'Leader',
                joinedAt: new Date()
            }]
        });
       
        await clan.save();
       
        res.status(201).json({
            message: 'Clan created successfully',
            clan
        });
       
    } catch (error) {
        console.error('Create clan error:', error);
        res.status(500).json({ 
            error: 'Failed to create clan',
            details: error.message 
        });
    }
});
// Tournament endpoints
// Mavjud GET /api/tournaments endpoint'ini shunday o'zgartiring:
app.get('/api/tournaments', async (req, res) => {
    try {
        const { status = 'all', game = '', page = 1, limit = 20 } = req.query;
        const skip = (page - 1) * limit;
        
        let query = {};
        
        // Agar status 'all' bo'lmasa, filter qo'llaymiz
        if (status !== 'all') {
            query.status = status;
        }
        
        if (game) query.game = game;
        
        const tournaments = await Tournament.find(query)
            .populate('game', 'title coverImage')
            .populate('organizer', 'username avatar')
            .sort({ startDate: 1 })
            .skip(skip)
            .limit(parseInt(limit));
            
        const total = await Tournament.countDocuments(query);
        
        res.json({
            tournaments,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
        
    } catch (error) {
        console.error('Get tournaments error:', error);
        res.status(500).json({ error: 'Failed to fetch tournaments' });
    }
});
// Server.js ga qo'shing (GET /api/tournaments dan keyin)

// Create Tournament API
app.post('/api/tournaments', authenticateToken, async (req, res) => {
    try {
        const {
            title,
            game,
            description,
            type,
            format,
            maxParticipants,
            platform,
            prizePool,
            entryFee,
            startDate,
            registrationDeadline,
            rules,
            streamUrl
        } = req.body;
        
        // Validation
        if (!title || !game || !description || !startDate) {
            return res.status(400).json({ error: 'Missing required fields' });
        }
        
        // Check if game exists
        const gameExists = await Game.findById(game);
        if (!gameExists) {
            return res.status(404).json({ error: 'Game not found' });
        }
        
        // Platform ni tekshirish
        const validPlatforms = ['PC', 'PlayStation', 'Xbox', 'Nintendo Switch', 'Cross-Platform', 'Mobile'];
        if (!validPlatforms.includes(platform)) {
            return res.status(400).json({ error: 'Invalid platform' });
        }
        
        // Tournament yaratish
        const tournament = new Tournament({
            title,
            game,
            description,
            organizer: req.user._id,
            type,
            format,
            maxParticipants: parseInt(maxParticipants),
            platform,
            prizePool: parseFloat(prizePool) || 0,
            entryFee: parseFloat(entryFee) || 0,
            startDate: new Date(startDate),
            registrationDeadline: registrationDeadline ? new Date(registrationDeadline) : undefined,
            rules: Array.isArray(rules) ? rules : (rules ? [rules] : []),
            streamUrl: streamUrl || undefined,
            currentParticipants: 0,
            status: new Date(startDate) > new Date() ? 'upcoming' : 'ongoing',
            participants: []
        });
        
        await tournament.save();
        
        // Populate game va organizer ma'lumotlari
        await tournament.populate('game', 'title coverImage');
        await tournament.populate('organizer', 'username avatar');
        
        res.status(201).json({
            message: 'Tournament created successfully',
            tournament
        });
        
    } catch (error) {
        console.error('Create tournament error:', error);
        res.status(500).json({ error: 'Failed to create tournament: ' + error.message });
    }
});
// Live streams
app.get('/api/streams/live', async (req, res) => {
    try {
        const streams = await Streaming.find({ isLive: true })
            .populate('user', 'username avatar')
            .populate('game', 'title')
            .sort({ viewers: -1 })
            .limit(20);
           
        res.json(streams);
       
    } catch (error) {
        console.error('Get live streams error:', error);
        res.status(500).json({ error: 'Failed to fetch live streams' });
    }
});
// Leaderboards
app.get('/api/leaderboards/:gameId', async (req, res) => {
    try {
        const { type = 'level', page = 1, limit = 50 } = req.query;
       
        const leaderboard = await UserGameStats.find({ game: req.params.gameId })
            .populate('user', 'username avatar')
            .sort({ [type]: -1 })
            .skip((page - 1) * limit)
            .limit(parseInt(limit));
           
        const total = await UserGameStats.countDocuments({ game: req.params.gameId });
       
        // Add rank position
        const leaderboardWithRank = leaderboard.map((stat, index) => ({
            ...stat.toObject(),
            position: (page - 1) * limit + index + 1
        }));
       
        res.json({
            leaderboard: leaderboardWithRank,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
       
    } catch (error) {
        console.error('Leaderboard error:', error);
        res.status(500).json({ error: 'Failed to fetch leaderboard' });
    }
});
// Achievement checking helper function
async function checkAchievements(userId, gameId, newStats) {
    try {
        const gameAchievements = await Achievement.find({ game: gameId });
        const unlocked = [];
       
        for (const achievement of gameAchievements) {
            const userStats = await UserGameStats.findOne({ user: userId, game: gameId });
           
            if (!userStats) continue;
           
            let requirementsMet = true;
           
            // Check each requirement
            for (const [requirement, value] of Object.entries(achievement.requirements)) {
                if (userStats[requirement] < value) {
                    requirementsMet = false;
                    break;
                }
            }
           
            // Check if already unlocked
            const alreadyUnlocked = achievement.unlockedBy.some(
                unlock => unlock.user.toString() === userId.toString()
            );
           
            if (requirementsMet && !alreadyUnlocked) {
                achievement.unlockedBy.push({
                    user: userId,
                    unlockedAt: new Date()
                });
               
                await achievement.save();
               
                unlocked.push({
                    name: achievement.name,
                    description: achievement.description,
                    icon: achievement.icon,
                    points: achievement.points,
                    rarity: achievement.rarity
                });
            }
        }
       
        return unlocked;
       
    } catch (error) {
        console.error('Check achievements error:', error);
        return [];
    }
}
// Initialize some default games
async function initializeDefaultGames() {
    const defaultGames = [
        {
            title: "Valorant",
            description: "A 5v5 character-based tactical shooter",
            genre: ["FPS", "Tactical"],
            platform: ["PC"],
            coverImage: "https://images.unsplash.com/photo-1593305841991-05c297ba4575?auto=format&fit=crop&w=800",
            rating: 4.5,
            developer: "Riot Games",
            publisher: "Riot Games"
        },
        {
            title: "League of Legends",
            description: "A multiplayer online battle arena game",
            genre: ["MOBA"],
            platform: ["PC"],
            coverImage: "https://images.unsplash.com/photo-1534423861386-85a16f5d13fd?auto=format&fit=crop&w=800",
            rating: 4.3,
            developer: "Riot Games",
            publisher: "Riot Games"
        },
        {
            title: "Counter-Strike 2",
            description: "Tactical first-person shooter",
            genre: ["FPS"],
            platform: ["PC"],
            coverImage: "https://images.unsplash.com/photo-1552820728-8b83bb6b773f?auto=format&fit=crop&w-800",
            rating: 4.7,
            developer: "Valve",
            publisher: "Valve"
        },
        {
            title: "Fortnite",
            description: "Battle Royale and creative game",
            genre: ["Battle Royale"],
            platform: ["PC", "PlayStation", "Xbox", "Mobile"],
            coverImage: "https://images.unsplash.com/photo-1511512578047-dfb367046420?auto=format&fit=crop&w=800",
            rating: 4.2,
            developer: "Epic Games",
            publisher: "Epic Games"
        },
        {
            title: "Dota 2",
            description: "Multiplayer online battle arena",
            genre: ["MOBA"],
            platform: ["PC"],
            coverImage: "https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=800",
            rating: 4.4,
            developer: "Valve",
            publisher: "Valve"
        }
    ];
   
    try {
        for (const game of defaultGames) {
            const exists = await Game.findOne({ title: game.title });
            if (!exists) {
                await Game.create(game);
            }
        }
        console.log('✅ Default games initialized');
    } catch (error) {
        console.error('Error initializing games:', error);
    }
}
// Initialize games on server start
initializeDefaultGames();
// Game details page endpoint
app.get('/api/games/:id/details', async (req, res) => {
    try {
        const game = await Game.findById(req.params.id);
       
        if (!game) {
            return res.status(404).json({ error: 'Game not found' });
        }
       
        // Get leaderboard
        const leaderboard = await UserGameStats.find({ game: game._id })
            .populate('user', 'username avatar')
            .sort({ level: -1 })
            .limit(20);
           
        // Get clans playing this game
        const clans = await Clan.find({ games: game._id })
            .select('name tag logo members founder stats')
            .populate('founder', 'username')
            .limit(10);
           
        // Get upcoming tournaments
        const tournaments = await Tournament.find({
            game: game._id,
            status: 'upcoming'
        }).sort({ startDate: 1 }).limit(5);
       
        // Get game guides/tips
        const guides = await Content.find({
            tags: { $in: [game.title.toLowerCase(), 'guide', 'tips'] }
        }).populate('createdBy', 'username avatar').limit(5);
       
        res.json({
            game,
            leaderboard,
            clans,
            tournaments,
            guides
        });
       
    } catch (error) {
        console.error('Game details error:', error);
        res.status(500).json({ error: 'Failed to fetch game details' });
    }
});
// User game library
app.get('/api/user/games', authenticateToken, async (req, res) => {
    try {
        const userGames = await UserGameStats.find({ user: req.user._id })
            .populate('game', 'title coverImage genre platform rating')
            .sort({ playTime: -1 });
           
        res.json(userGames);
       
    } catch (error) {
        console.error('User games error:', error);
        res.status(500).json({ error: 'Failed to fetch user games' });
    }
});
// Add game to library
app.post('/api/user/games/add', authenticateToken, async (req, res) => {
    try {
        const { gameId } = req.body;
       
        const exists = await UserGameStats.findOne({
            user: req.user._id,
            game: gameId
        });
       
        if (exists) {
            return res.status(409).json({ error: 'Game already in library' });
        }
       
        const userGame = new UserGameStats({
            user: req.user._id,
            game: gameId,
            playTime: 0,
            level: 1,
            rank: 'Bronze'
        });
       
        await userGame.save();
       
        res.json({
            message: 'Game added to library',
            userGame
        });
       
    } catch (error) {
        console.error('Add game error:', error);
        res.status(500).json({ error: 'Failed to add game to library' });
    }
});
// Record match results
app.post('/api/gaming/match', authenticateToken, async (req, res) => {
    try {
        const { gameId, result, score, duration, stats } = req.body;
       
        let gameStats = await UserGameStats.findOne({
            user: req.user._id,
            game: gameId
        });
       
        if (!gameStats) {
            return res.status(404).json({ error: 'Game not found in library' });
        }
       
        // Update basic stats
        if (result === 'win') {
            gameStats.wins += 1;
        } else if (result === 'loss') {
            gameStats.losses += 1;
        }
       
        gameStats.playTime += duration || 0;
       
        // Add to recent matches (keep only last 10)
        gameStats.recentMatches.unshift({
            result,
            score,
            duration,
            date: new Date()
        });
       
        if (gameStats.recentMatches.length > 10) {
            gameStats.recentMatches.pop();
        }
       
        // Update specific game stats
        if (stats) {
            Object.keys(stats).forEach(key => {
                if (typeof stats[key] === 'number') {
                    gameStats[key] = (gameStats[key] || 0) + stats[key];
                }
            });
        }
       
        // Calculate K/D ratio
        if (gameStats.deaths > 0) {
            gameStats.kdRatio = (gameStats.kills / gameStats.deaths).toFixed(2);
        }
       
        // Calculate win rate
        const totalGames = gameStats.wins + gameStats.losses;
        if (totalGames > 0) {
            gameStats.winRate = ((gameStats.wins / totalGames) * 100).toFixed(1);
        }
       
        // Level up based on play time (1 level per 10 hours)
        gameStats.level = Math.floor(gameStats.playTime / 10) + 1;
       
        // Update rank based on level
        if (gameStats.level >= 50) gameStats.rank = 'Challenger';
        else if (gameStats.level >= 40) gameStats.rank = 'Grandmaster';
        else if (gameStats.level >= 30) gameStats.rank = 'Master';
        else if (gameStats.level >= 25) gameStats.rank = 'Diamond';
        else if (gameStats.level >= 20) gameStats.rank = 'Platinum';
        else if (gameStats.level >= 15) gameStats.rank = 'Gold';
        else if (gameStats.level >= 10) gameStats.rank = 'Silver';
       
        await gameStats.save();
       
        // Check for achievements
        const unlockedAchievements = await checkAchievements(req.user._id, gameId, stats);
       
        res.json({
            message: 'Match recorded',
            gameStats,
            unlockedAchievements
        });
       
    } catch (error) {
        console.error('Record match error:', error);
        res.status(500).json({ error: 'Failed to record match' });
    }
});
// Clan management endpoints
app.post('/api/clans/:id/join', authenticateToken, async (req, res) => {
    try {
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Check if user is already in clan
        const isMember = clan.members.some(member =>
            member.user.toString() === req.user._id.toString()
        );
       
        if (isMember) {
            return res.status(409).json({ error: 'Already a member of this clan' });
        }
       
        // Check requirements
        if (clan.requirements) {
            const userStats = await UserGameStats.findOne({
                user: req.user._id,
                game: clan.games[0] // Check first game
            });
           
            if (clan.requirements.minRank && userStats?.rank) {
                const rankOrder = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster', 'Challenger'];
                if (rankOrder.indexOf(userStats.rank) < rankOrder.indexOf(clan.requirements.minRank)) {
                    return res.status(403).json({ error: `Minimum rank required: ${clan.requirements.minRank}` });
                }
            }
           
            if (clan.requirements.minLevel && userStats?.level < clan.requirements.minLevel) {
                return res.status(403).json({ error: `Minimum level required: ${clan.requirements.minLevel}` });
            }
        }
       
        clan.members.push({
            user: req.user._id,
            role: 'Recruit',
            joinedAt: new Date()
        });
       
        clan.stats.totalMembers += 1;
       
        await clan.save();
       
        res.json({
            message: 'Joined clan successfully',
            clan
        });
       
    } catch (error) {
        console.error('Join clan error:', error);
        res.status(500).json({ error: 'Failed to join clan' });
    }
});
// Tournament registration
app.post('/api/tournaments/:id/register', authenticateToken, async (req, res) => {
    try {
        const tournament = await Tournament.findById(req.params.id);
       
        if (!tournament) {
            return res.status(404).json({ error: 'Tournament not found' });
        }
       
        if (tournament.status !== 'upcoming') {
            return res.status(400).json({ error: 'Tournament registration closed' });
        }
       
        if (tournament.currentParticipants >= tournament.maxParticipants) {
            return res.status(400).json({ error: 'Tournament is full' });
        }
       
        // Check if already registered
        const isRegistered = tournament.participants.some(p =>
            p.user.toString() === req.user._id.toString()
        );
       
        if (isRegistered) {
            return res.status(409).json({ error: 'Already registered for this tournament' });
        }
       
        tournament.participants.push({
            user: req.user._id,
            registeredAt: new Date(),
            status: 'registered'
        });
       
        tournament.currentParticipants += 1;
       
        await tournament.save();
       
        res.json({
            message: 'Registered for tournament successfully',
            tournament
        });
       
    } catch (error) {
        console.error('Tournament registration error:', error);
        res.status(500).json({ error: 'Failed to register for tournament' });
    }
});
// Stream management
app.post('/api/streams/start', authenticateToken, upload.single('thumbnail'), async (req, res) => {
    try {
        const { title, gameId, streamUrl } = req.body;
        let thumbnailUrl = req.body.thumbnail;
       
        const existingStream = await Streaming.findOne({ user: req.user._id, isLive: true });
       
        if (existingStream) {
            return res.status(409).json({ error: 'You are already streaming' });
        }
       
        if (req.file) {
            thumbnailUrl = await uploadToCloudinary(req.file);
        } else if (thumbnailUrl && thumbnailUrl.startsWith('data:')) {
            thumbnailUrl = await uploadToCloudinary(thumbnailUrl);
        }
       
        const stream = new Streaming({
            user: req.user._id,
            title,
            game: gameId,
            streamUrl,
            thumbnail: thumbnailUrl,
            isLive: true,
            startedAt: new Date(),
            viewers: 0
        });
       
        await stream.save();
       
        res.json({
            message: 'Stream started successfully',
            stream
        });
       
    } catch (error) {
        console.error('Start stream error:', error);
        res.status(500).json({ error: 'Failed to start stream' });
    }
});
app.post('/api/streams/stop', authenticateToken, async (req, res) => {
    try {
        const stream = await Streaming.findOne({
            user: req.user._id,
            isLive: true
        });
       
        if (!stream) {
            return res.status(404).json({ error: 'No active stream found' });
        }
       
        stream.isLive = false;
        await stream.save();
       
        res.json({
            message: 'Stream stopped successfully'
        });
       
    } catch (error) {
        console.error('Stop stream error:', error);
        res.status(500).json({ error: 'Failed to stop stream' });
    }
});
// Achievements endpoints
app.get('/api/achievements', async (req, res) => {
    try {
        const achievements = await Achievement.find()
            .populate('game', 'title')
            .sort({ rarity: -1, points: -1 });
           
        res.json(achievements);
       
    } catch (error) {
        console.error('Get achievements error:', error);
        res.status(500).json({ error: 'Failed to fetch achievements' });
    }
});
app.get('/api/user/achievements', authenticateToken, async (req, res) => {
    try {
        const achievements = await Achievement.find({
            'unlockedBy.user': req.user._id
        }).populate('game', 'title');
       
        res.json(achievements);
       
    } catch (error) {
        console.error('Get user achievements error:', error);
        res.status(500).json({ error: 'Failed to fetch user achievements' });
    }
});
// Get clan details
app.get('/api/clans/:id/details', async (req, res) => {
    try {
        const clan = await Clan.findById(req.params.id)
            .populate('founder', 'username avatar')
            .populate('members.user', 'username avatar')
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Get clan members with their game stats
        const membersWithStats = await Promise.all(clan.members.map(async (member) => {
            const userStats = await UserGameStats.find({ user: member.user })
                .populate('game', 'title')
                .limit(3);
           
            return {
                ...member.toObject(),
                stats: userStats
            };
        }));
       
        // Get clan tournaments
        const tournaments = await Tournament.find({
            'participants.team': clan.name
        }).sort({ startDate: -1 }).limit(5);
       
        // Get clan activity
        const clanContent = await Content.find({
            'tags': { $in: [clan.name.toLowerCase(), clan.tag.toLowerCase()] }
        }).populate('createdBy', 'username avatar').limit(10);
       
        res.json({
            clan: {
                ...clan.toObject(),
                members: membersWithStats
            },
            tournaments,
            activity: clanContent
        });
       
    } catch (error) {
        console.error('Clan details error:', error);
        res.status(500).json({ error: 'Failed to fetch clan details' });
    }
});
// Get clan by ID
app.get('/api/clans/:id', async (req, res) => {
    try {
        const clan = await Clan.findById(req.params.id)
            .populate('founder', 'username avatar')
            .populate('games', 'title coverImage');
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        res.json(clan);
       
    } catch (error) {
        console.error('Get clan error:', error);
        res.status(500).json({ error: 'Failed to fetch clan' });
    }
});
// Update clan (clan leaders only)
app.put('/api/clans/:id', authenticateToken, upload.fields([{ name: 'logo' }, { name: 'banner' }]), async (req, res) => {
    try {
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Check if user is clan leader or officer
        const member = clan.members.find(m =>
            m.user.toString() === req.user._id.toString() &&
            (m.role === 'Leader' || m.role === 'Officer')
        );
       
        if (!member) {
            return res.status(403).json({ error: 'Only clan leaders and officers can update clan settings' });
        }
       
        const { description, recruitmentStatus, discordLink, website, requirements } = req.body;
       
        if (description) clan.description = description;
        if (discordLink) clan.discordLink = discordLink;
        if (website) clan.website = website;
       
        // Handle recruitment status
        if (recruitmentStatus === 'open') {
            clan.requirements = undefined;
        } else if (recruitmentStatus === 'apply') {
            clan.requirements = requirements;
        }
       
        // Handle uploads
        if (req.files.logo && req.files.logo[0]) {
            clan.logo = await uploadToCloudinary(req.files.logo[0]);
        } else if (req.body.logo && req.body.logo.startsWith('data:')) {
            clan.logo = await uploadToCloudinary(req.body.logo);
        }

        if (req.files.banner && req.files.banner[0]) {
            clan.banner = await uploadToCloudinary(req.files.banner[0]);
        } else if (req.body.banner && req.body.banner.startsWith('data:')) {
            clan.banner = await uploadToCloudinary(req.body.banner);
        }
       
        await clan.save();
       
        res.json({
            message: 'Clan updated successfully',
            clan
        });
       
    } catch (error) {
        console.error('Update clan error:', error);
        res.status(500).json({ error: 'Failed to update clan' });
    }
});
// Leave clan
app.post('/api/clans/:id/leave', authenticateToken, async (req, res) => {
    try {
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Find member index
        const memberIndex = clan.members.findIndex(m =>
            m.user.toString() === req.user._id.toString()
        );
       
        if (memberIndex === -1) {
            return res.status(404).json({ error: 'You are not a member of this clan' });
        }
       
        // Check if user is the last leader
        const member = clan.members[memberIndex];
        if (member.role === 'Leader') {
            const otherLeaders = clan.members.filter(m =>
                m.role === 'Leader' && m.user.toString() !== req.user._id.toString()
            );
           
            if (otherLeaders.length === 0) {
                return res.status(400).json({
                    error: 'You cannot leave as the only leader. Transfer leadership first or delete the clan.'
                });
            }
        }
       
        // Remove member
        clan.members.splice(memberIndex, 1);
        clan.stats.totalMembers -= 1;
       
        await clan.save();
       
        res.json({
            message: 'Left clan successfully'
        });
       
    } catch (error) {
        console.error('Leave clan error:', error);
        res.status(500).json({ error: 'Failed to leave clan' });
    }
});
// Clan member management
app.post('/api/clans/:id/members/:memberId', authenticateToken, async (req, res) => {
    try {
        const { action } = req.body; // 'promote', 'demote', 'kick'
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Check if user has permission
        const userMember = clan.members.find(m =>
            m.user.toString() === req.user._id.toString()
        );
       
        if (!userMember || !['Leader', 'Officer'].includes(userMember.role)) {
            return res.status(403).json({ error: 'You do not have permission to manage members' });
        }
       
        // Find target member
        const targetMemberIndex = clan.members.findIndex(m =>
            m.user.toString() === req.params.memberId
        );
       
        if (targetMemberIndex === -1) {
            return res.status(404).json({ error: 'Member not found' });
        }
       
        const targetMember = clan.members[targetMemberIndex];
       
        // Perform action
        switch (action) {
            case 'promote':
                if (targetMember.role === 'Recruit') targetMember.role = 'Member';
                else if (targetMember.role === 'Member') targetMember.role = 'Officer';
                break;
               
            case 'demote':
                if (targetMember.role === 'Officer') targetMember.role = 'Member';
                else if (targetMember.role === 'Member') targetMember.role = 'Recruit';
                break;
               
            case 'kick':
                // Cannot kick leaders unless you're a leader
                if (targetMember.role === 'Leader' && userMember.role !== 'Leader') {
                    return res.status(403).json({ error: 'Only leaders can kick other leaders' });
                }
               
                clan.members.splice(targetMemberIndex, 1);
                clan.stats.totalMembers -= 1;
                break;
               
            default:
                return res.status(400).json({ error: 'Invalid action' });
        }
       
        await clan.save();
       
        res.json({
            message: `Member ${action}ed successfully`
        });
       
    } catch (error) {
        console.error('Member management error:', error);
        res.status(500).json({ error: 'Failed to manage member' });
    }
});
// Transfer clan leadership
app.post('/api/clans/:id/transfer-leadership', authenticateToken, async (req, res) => {
    try {
        const { newLeaderId } = req.body;
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Check if user is current leader
        const currentLeader = clan.members.find(m =>
            m.user.toString() === req.user._id.toString() &&
            m.role === 'Leader'
        );
       
        if (!currentLeader) {
            return res.status(403).json({ error: 'Only the current leader can transfer leadership' });
        }
       
        // Find new leader
        const newLeaderIndex = clan.members.findIndex(m =>
            m.user.toString() === newLeaderId
        );
       
        if (newLeaderIndex === -1) {
            return res.status(404).json({ error: 'New leader not found in clan' });
        }
       
        // Update roles
        currentLeader.role = 'Officer'; // Demote current leader
        clan.members[newLeaderIndex].role = 'Leader'; // Promote new leader
       
        // Update founder if needed
        if (clan.founder.toString() === req.user._id.toString()) {
            clan.founder = newLeaderId;
        }
       
        await clan.save();
       
        res.json({
            message: 'Leadership transferred successfully'
        });
       
    } catch (error) {
        console.error('Transfer leadership error:', error);
        res.status(500).json({ error: 'Failed to transfer leadership' });
    }
});
// Delete clan
app.delete('/api/clans/:id', authenticateToken, async (req, res) => {
    try {
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Check if user is clan leader
        const isLeader = clan.members.some(m =>
            m.user.toString() === req.user._id.toString() &&
            m.role === 'Leader'
        );
       
        if (!isLeader) {
            return res.status(403).json({ error: 'Only clan leaders can delete the clan' });
        }
       
        // Delete clan and related data
        await Tournament.deleteMany({ organizer: req.user._id, 'participants.team': clan.name });
       
        // Remove clan references from user content
        await Content.updateMany(
            { tags: { $in: [clan.name.toLowerCase(), clan.tag.toLowerCase()] } },
            { $pull: { tags: { $in: [clan.name.toLowerCase(), clan.tag.toLowerCase()] } } }
        );
       
        // Delete the clan
        await clan.deleteOne();
       
        res.json({
            message: 'Clan deleted successfully'
        });
       
    } catch (error) {
        console.error('Delete clan error:', error);
        res.status(500).json({ error: 'Failed to delete clan' });
    }
});
// Get clan chat messages
app.get('/api/clans/:id/chat', authenticateToken, async (req, res) => {
    try {
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Check if user is clan member
        const isMember = clan.members.some(m =>
            m.user.toString() === req.user._id.toString()
        );
       
        if (!isMember) {
            return res.status(403).json({ error: 'Only clan members can access chat' });
        }
       
        // In production, implement real chat system with WebSockets
        // For now, return sample messages
        const messages = [
            {
                user: { username: 'Clan Leader', avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=leader' },
                message: 'Welcome to the clan chat!',
                timestamp: new Date(Date.now() - 3600000)
            },
            {
                user: { username: 'ProGamer', avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=pro' },
                message: 'Anyone for some practice?',
                timestamp: new Date(Date.now() - 1800000)
            },
            {
                user: { username: 'ShootMaster', avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=shooter' },
                message: 'Tournament starts in 1 hour!',
                timestamp: new Date(Date.now() - 600000)
            }
        ];
       
        res.json(messages);
       
    } catch (error) {
        console.error('Clan chat error:', error);
        res.status(500).json({ error: 'Failed to fetch chat messages' });
    }
});
// Send clan chat message
app.post('/api/clans/:id/chat', authenticateToken, async (req, res) => {
    try {
        const { message } = req.body;
        const clan = await Clan.findById(req.params.id);
       
        if (!clan) {
            return res.status(404).json({ error: 'Clan not found' });
        }
       
        // Check if user is clan member
        const isMember = clan.members.some(m =>
            m.user.toString() === req.user._id.toString()
        );
       
        if (!isMember) {
            return res.status(403).json({ error: 'Only clan members can send messages' });
        }
       
        // In production, save to database and broadcast via WebSocket
        const chatMessage = {
            user: req.user,
            message,
            timestamp: new Date()
        };
       
        res.json({
            message: 'Message sent',
            chatMessage
        });
       
    } catch (error) {
        console.error('Send chat error:', error);
        res.status(500).json({ error: 'Failed to send message' });
    }
});
// ===== YANGI ENDPOINT'LAR =====
// User Gaming Profile Update
app.put('/api/user/gaming-profile', authenticateToken, async (req, res) => {
    try {
        const { displayName, title, preferredGames, privacySettings } = req.body;
       
        const updateData = {};
        if (displayName) updateData['gamingProfile.displayName'] = displayName;
        if (title) updateData['gamingProfile.title'] = title;
        if (preferredGames) updateData['gamingProfile.preferredGames'] = preferredGames;
        if (privacySettings) updateData['gamingProfile.privacySettings'] = privacySettings;
       
        const user = await User.findByIdAndUpdate(
            req.user._id,
            { $set: updateData },
            { new: true }
        ).select('-password');
       
        res.json({
            message: 'Gaming profile updated',
            user
        });
       
    } catch (error) {
        console.error('Update gaming profile error:', error);
        res.status(500).json({ error: 'Failed to update gaming profile' });
    }
});
// Record Match History
app.post('/api/match-history', authenticateToken, async (req, res) => {
    try {
        const { players, game, matchType, duration, result, winningTeam, map, tournament, replayUrl, stats } = req.body;
       
        const match = new MatchHistory({
            players,
            game,
            matchType,
            duration,
            result,
            winningTeam,
            map,
            tournament,
            replayUrl,
            stats
        });
       
        await match.save();
       
        // Update player stats
        for (const player of players) {
            if (player.user) {
                await updatePlayerStats(player.user, game, player, result === 'win' && player.team === winningTeam);
            }
        }
       
        res.status(201).json({
            message: 'Match recorded',
            match
        });
       
    } catch (error) {
        console.error('Record match error:', error);
        res.status(500).json({ error: 'Failed to record match' });
    }
});
// Get User Match History
app.get('/api/user/match-history', authenticateToken, async (req, res) => {
    try {
        const { page = 1, limit = 20, game = '' } = req.query;
        const skip = (page - 1) * limit;
       
        let query = { 'players.user': req.user._id };
        if (game) query.game = game;
       
        const matches = await MatchHistory.find(query)
            .populate('game', 'title coverImage')
            .populate('players.user', 'username avatar')
            .sort({ recordedAt: -1 })
            .skip(skip)
            .limit(parseInt(limit));
           
        const total = await MatchHistory.countDocuments(query);
       
        res.json({
            matches,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
       
    } catch (error) {
        console.error('Get match history error:', error);
        res.status(500).json({ error: 'Failed to fetch match history' });
    }
});
// Friend System Endpoints
app.post('/api/friends/request', authenticateToken, async (req, res) => {
    try {
        const { friendId } = req.body;
       
        if (req.user._id.toString() === friendId) {
            return res.status(400).json({ error: 'Cannot send friend request to yourself' });
        }
       
        const existingRequest = await Friend.findOne({
            $or: [
                { user: req.user._id, friend: friendId },
                { user: friendId, friend: req.user._id }
            ]
        });
       
        if (existingRequest) {
            return res.status(409).json({ error: 'Friend request already exists' });
        }
       
        const friendRequest = new Friend({
            user: req.user._id,
            friend: friendId,
            status: 'pending'
        });
       
        await friendRequest.save();
       
        // Create notification
        const notification = new Notification({
            user: friendId,
            type: 'friend_request',
            title: 'New Friend Request',
            message: `${req.user.username} sent you a friend request`,
            data: { fromUser: req.user._id },
            actionUrl: `/profile.html?id=${req.user._id}`
        });
       
        await notification.save();
       
        res.json({
            message: 'Friend request sent',
            friendRequest
        });
       
    } catch (error) {
        console.error('Friend request error:', error);
        res.status(500).json({ error: 'Failed to send friend request' });
    }
});
app.post('/api/friends/accept/:requestId', authenticateToken, async (req, res) => {
    try {
        const friendRequest = await Friend.findById(req.params.requestId);
       
        if (!friendRequest) {
            return res.status(404).json({ error: 'Friend request not found' });
        }
       
        if (friendRequest.friend.toString() !== req.user._id.toString()) {
            return res.status(403).json({ error: 'Not authorized to accept this request' });
        }
       
        friendRequest.status = 'accepted';
        await friendRequest.save();
       
        res.json({
            message: 'Friend request accepted',
            friendRequest
        });
       
    } catch (error) {
        console.error('Accept friend request error:', error);
        res.status(500).json({ error: 'Failed to accept friend request' });
    }
});
// Get User Friends
app.get('/api/friends', authenticateToken, async (req, res) => {
    try {
        const friends = await Friend.find({
            $or: [
                { user: req.user._id, status: 'accepted' },
                { friend: req.user._id, status: 'accepted' }
            ]
        })
        .populate('user', 'username avatar isStreaming gamingProfile.title')
        .populate('friend', 'username avatar isStreaming gamingProfile.title');
       
        const friendList = friends.map(friend => {
            const isUser = friend.user._id.toString() === req.user._id.toString();
            return isUser ? friend.friend : friend.user;
        });
       
        res.json(friendList);
       
    } catch (error) {
        console.error('Get friends error:', error);
        res.status(500).json({ error: 'Failed to fetch friends' });
    }
});
// Get Online Friends
app.get('/api/friends/online', authenticateToken, async (req, res) => {
    try {
        const friends = await Friend.find({
            $or: [
                { user: req.user._id, status: 'accepted' },
                { friend: req.user._id, status: 'accepted' }
            ]
        })
        .populate('user', 'username avatar isStreaming gamingProfile.title')
        .populate('friend', 'username avatar isStreaming gamingProfile.title');
       
        const onlineFriends = friends.filter(friend => {
            const friendUser = friend.user._id.toString() === req.user._id.toString()
                ? friend.friend
                : friend.user;
            return friendUser.isStreaming;
        });
       
        res.json(onlineFriends);
       
    } catch (error) {
        console.error('Get online friends error:', error);
        res.status(500).json({ error: 'Failed to fetch online friends' });
    }
});
// Notification Endpoints
app.get('/api/notifications', authenticateToken, async (req, res) => {
    try {
        const { unreadOnly = false } = req.query;
       
        let query = { user: req.user._id };
        if (unreadOnly === 'true') {
            query.read = false;
        }
       
        const notifications = await Notification.find(query)
            .sort({ createdAt: -1 })
            .limit(50);
           
        res.json(notifications);
       
    } catch (error) {
        console.error('Get notifications error:', error);
        res.status(500).json({ error: 'Failed to fetch notifications' });
    }
});
app.put('/api/notifications/:id/read', authenticateToken, async (req, res) => {
    try {
        const notification = await Notification.findOneAndUpdate(
            { _id: req.params.id, user: req.user._id },
            { read: true },
            { new: true }
        );
       
        if (!notification) {
            return res.status(404).json({ error: 'Notification not found' });
        }
       
        res.json({
            message: 'Notification marked as read',
            notification
        });
       
    } catch (error) {
        console.error('Mark notification read error:', error);
        res.status(500).json({ error: 'Failed to mark notification as read' });
    }
});
app.delete('/api/notifications/:id', authenticateToken, async (req, res) => {
    try {
        await Notification.findOneAndDelete({
            _id: req.params.id,
            user: req.user._id
        });
       
        res.json({
            message: 'Notification deleted'
        });
       
    } catch (error) {
        console.error('Delete notification error:', error);
        res.status(500).json({ error: 'Failed to delete notification' });
    }
});
// Clan Invitation Endpoints
app.post('/api/clans/:id/invite', authenticateToken, async (req, res) => {
    try {
        const { userId, message } = req.body;
        const clanId = req.params.id;
       
        // Check if user is clan leader/officer
        const clan = await Clan.findById(clanId);
        const member = clan.members.find(m =>
            m.user.toString() === req.user._id.toString() &&
            (m.role === 'Leader' || m.role === 'Officer')
        );
       
        if (!member) {
            return res.status(403).json({ error: 'Only clan leaders and officers can send invitations' });
        }
       
        // Check if user is already in clan
        const isMember = clan.members.some(m =>
            m.user.toString() === userId.toString()
        );
       
        if (isMember) {
            return res.status(409).json({ error: 'User is already in the clan' });
        }
       
        // Check for existing invitation
        const existingInvitation = await ClanInvitation.findOne({
            clan: clanId,
            invitedUser: userId,
            status: 'pending'
        });
       
        if (existingInvitation) {
            return res.status(409).json({ error: 'Invitation already sent' });
        }
       
        const invitation = new ClanInvitation({
            clan: clanId,
            invitedUser: userId,
            invitedBy: req.user._id,
            message,
            status: 'pending'
        });
       
        await invitation.save();
       
        // Create notification
        const notification = new Notification({
            user: userId,
            type: 'clan_invite',
            title: 'Clan Invitation',
            message: `You've been invited to join ${clan.name}`,
            data: {
                clanId: clan._id,
                clanName: clan.name,
                invitedBy: req.user._id
            },
            actionUrl: `/clan.html?id=${clan._id}`
        });
       
        await notification.save();
       
        res.status(201).json({
            message: 'Invitation sent',
            invitation
        });
       
    } catch (error) {
        console.error('Send clan invitation error:', error);
        res.status(500).json({ error: 'Failed to send invitation' });
    }
});
// Accept Clan Invitation
app.post('/api/clans/invitations/:id/accept', authenticateToken, async (req, res) => {
    try {
        const invitation = await ClanInvitation.findById(req.params.id)
            .populate('clan');
       
        if (!invitation) {
            return res.status(404).json({ error: 'Invitation not found' });
        }
       
        if (invitation.invitedUser.toString() !== req.user._id.toString()) {
            return res.status(403).json({ error: 'Not authorized to accept this invitation' });
        }
       
        if (invitation.status !== 'pending') {
            return res.status(400).json({ error: 'Invitation already processed' });
        }
       
        // Add user to clan
        const clan = invitation.clan;
        clan.members.push({
            user: req.user._id,
            role: 'Recruit',
            joinedAt: new Date()
        });
       
        clan.stats.totalMembers += 1;
        await clan.save();
       
        // Update invitation status
        invitation.status = 'accepted';
        await invitation.save();
       
        // Delete other pending invitations to same clan
        await ClanInvitation.deleteMany({
            invitedUser: req.user._id,
            clan: clan._id,
            status: 'pending'
        });
       
        res.json({
            message: 'Joined clan successfully',
            clan
        });
       
    } catch (error) {
        console.error('Accept clan invitation error:', error);
        res.status(500).json({ error: 'Failed to accept invitation' });
    }
});
// Get Pending Invitations
app.get('/api/clans/invitations/pending', authenticateToken, async (req, res) => {
    try {
        const invitations = await ClanInvitation.find({
            invitedUser: req.user._id,
            status: 'pending'
        })
        .populate('clan', 'name tag logo')
        .populate('invitedBy', 'username avatar')
        .sort({ createdAt: -1 });
       
        res.json(invitations);
       
    } catch (error) {
        console.error('Get pending invitations error:', error);
        res.status(500).json({ error: 'Failed to fetch invitations' });
    }
});
// Search Users for Invitation
app.get('/api/users/search', authenticateToken, async (req, res) => {
    try {
        const { query } = req.query;
       
        if (!query || query.length < 3) {
            return res.status(400).json({ error: 'Search query must be at least 3 characters' });
        }
       
        const users = await User.find({
            $or: [
                { username: { $regex: query, $options: 'i' } },
                { 'gamingProfile.displayName': { $regex: query, $options: 'i' } }
            ]
        })
        .select('username avatar gamingProfile.displayName gamingProfile.title')
        .limit(20);
       
        res.json(users);
       
    } catch (error) {
        console.error('Search users error:', error);
        res.status(500).json({ error: 'Failed to search users' });
    }
});
// Get Global Leaderboard
app.get('/api/leaderboards/global', async (req, res) => {
    try {
        const { type = 'level', game = '', page = 1, limit = 100 } = req.query;
        const skip = (page - 1) * limit;
       
        let matchStage = {};
        if (game) {
            matchStage.game = new mongoose.Types.ObjectId(game);
        }
       
        const leaderboard = await UserGameStats.aggregate([
            { $match: matchStage },
            { $sort: { [type]: -1 } },
            { $skip: skip },
            { $limit: parseInt(limit) },
            {
                $lookup: {
                    from: 'users',
                    localField: 'user',
                    foreignField: '_id',
                    as: 'userInfo'
                }
            },
            { $unwind: '$userInfo' },
            {
                $lookup: {
                    from: 'games',
                    localField: 'game',
                    foreignField: '_id',
                    as: 'gameInfo'
                }
            },
            { $unwind: { path: '$gameInfo', preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    position: { $add: [skip, { $indexOfArray: [await UserGameStats.find(matchStage).sort({ [type]: -1 }).toArray(), '$_id'] }, 1] }, // Simple position
                    username: '$userInfo.username',
                    avatar: '$userInfo.avatar',
                    displayName: '$userInfo.gamingProfile.displayName',
                    gameTitle: '$gameInfo.title',
                    level: 1,
                    rank: 1,
                    wins: 1,
                    losses: 1,
                    playTime: 1,
                    winRate: 1,
                    kdRatio: 1
                }
            }
        ]);
       
        // Manual rank assignment (more accurate)
        const leaderboardWithRank = leaderboard.map((stat, index) => ({
            ...stat,
            position: skip + index + 1
        }));
       
        const total = await UserGameStats.countDocuments(matchStage);
       
        res.json({
            leaderboard: leaderboardWithRank,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            },
            sortBy: type,
            gameFilter: game || null
        });
       
    } catch (error) {
        console.error('Global leaderboard error:', error);
        res.status(500).json({ error: 'Failed to fetch global leaderboard' });
    }
});
// Get Daily/Monthly Leaderboards
app.get('/api/leaderboards/:period', async (req, res) => {
    try {
        const { period } = req.params; // daily, weekly, monthly
        const { game = '', type = 'level' } = req.query;
       
        let dateFilter = {};
        const now = new Date();
       
        if (period === 'daily') {
            const startOfDay = new Date(now.setHours(0, 0, 0, 0));
            dateFilter = { createdAt: { $gte: startOfDay } };
        } else if (period === 'weekly') {
            const weekStart = new Date(now);
            weekStart.setDate(now.getDate() - now.getDay());
            weekStart.setHours(0, 0, 0, 0);
            dateFilter = { createdAt: { $gte: weekStart } };
        } else if (period === 'monthly') {
            const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
            dateFilter = { createdAt: { $gte: monthStart } };
        } else {
            return res.status(400).json({ error: 'Invalid period. Use daily, weekly or monthly' });
        }
       
        let matchStage = dateFilter;
        if (game) {
            matchStage.game = new mongoose.Types.ObjectId(game);
        }
       
        const leaderboard = await UserGameStats.aggregate([
            { $match: matchStage },
            { $sort: { [type]: -1 } },
            { $limit: 100 },
            {
                $lookup: {
                    from: 'users',
                    localField: 'user',
                    foreignField: '_id',
                    as: 'userInfo'
                }
            },
            { $unwind: '$userInfo' },
            {
                $project: {
                    username: '$userInfo.username',
                    avatar: '$userInfo.avatar',
                    level: 1,
                    rank: 1,
                    wins: 1,
                    playTime: 1
                }
            }
        ]).map((stat, index) => ({
            ...stat,
            position: index + 1
        }));
       
        res.json({
            period,
            leaderboard,
            gameFilter: game || null
        });
       
    } catch (error) {
        console.error('Period leaderboard error:', error);
        res.status(500).json({ error: 'Failed to fetch period leaderboard' });
    }
});
// Helper function to update player stats
async function updatePlayerStats(userId, gameId, playerStats, isWinner) {
    try {
        let stats = await UserGameStats.findOne({
            user: userId,
            game: gameId
        });
       
        if (!stats) {
            stats = new UserGameStats({
                user: userId,
                game: gameId,
                level: 1,
                rank: 'Bronze'
            });
        }
       
        // Update basic stats
        if (isWinner) {
            stats.wins += 1;
        } else {
            stats.losses += 1;
        }
       
        // Update K/D/A
        stats.kills += playerStats.kills || 0;
        stats.deaths += playerStats.deaths || 0;
        stats.assists += playerStats.assists || 0;
       
        // Calculate K/D ratio
        if (stats.deaths > 0) {
            stats.kdRatio = (stats.kills / stats.deaths).toFixed(2);
        }
       
        // Calculate win rate
        const totalGames = stats.wins + stats.losses;
        if (totalGames > 0) {
            stats.winRate = ((stats.wins / totalGames) * 100).toFixed(1);
        }
       
        // Add experience
        const expGained = isWinner ? 100 : 50;
        stats.experience = (stats.experience || 0) + expGained;
       
        // Level up (1000 exp per level)
        const newLevel = Math.floor(stats.experience / 1000) + 1;
        if (newLevel > stats.level) {
            stats.level = newLevel;
           
            // Update rank based on level
            if (stats.level >= 50) stats.rank = 'Challenger';
            else if (stats.level >= 40) stats.rank = 'Grandmaster';
            else if (stats.level >= 30) stats.rank = 'Master';
            else if (stats.level >= 25) stats.rank = 'Diamond';
            else if (stats.level >= 20) stats.rank = 'Platinum';
            else if (stats.level >= 15) stats.rank = 'Gold';
            else if (stats.level >= 10) stats.rank = 'Silver';
           
            // Create level up notification
            const notification = new Notification({
                user: userId,
                type: 'achievement',
                title: 'Level Up!',
                message: `You've reached Level ${stats.level}!`,
                data: { level: stats.level, gameId: gameId }
            });
           
            await notification.save();
        }
       
        await stats.save();
       
    } catch (error) {
        console.error('Update player stats error:', error);
    }
}
// Game Detail Page Data
app.get('/api/games/:id/full', async (req, res) => {
    try {
        const game = await Game.findById(req.params.id);
       
        if (!game) {
            return res.status(404).json({ error: 'Game not found' });
        }
       
        // Get top clans for this game
        const topClans = await Clan.find({ games: game._id })
            .select('name tag logo stats members founder')
            .populate('founder', 'username')
            .sort({ 'stats.totalMembers': -1 })
            .limit(10);
       
        // Get upcoming tournaments
        const tournaments = await Tournament.find({
            game: game._id,
            status: 'upcoming'
        })
        .populate('organizer', 'username avatar')
        .sort({ startDate: 1 })
        .limit(10);
       
        // Get game guides
        const guides = await Content.find({
            tags: { $in: [game.title.toLowerCase(), 'guide', 'tutorial'] }
        })
        .populate('createdBy', 'username avatar')
        .sort({ likes: -1 })
        .limit(10);
       
        // Get popular streamers for this game
        const popularStreamers = await Streaming.find({
            game: game._id,
            isLive: true
        })
        .populate('user', 'username avatar')
        .sort({ viewers: -1 })
        .limit(10);
       
        // Get latest patches/news
        const news = await Content.find({
            tags: { $in: [game.title.toLowerCase(), 'news', 'patch'] }
        })
        .populate('createdBy', 'username avatar')
        .sort({ createdAt: -1 })
        .limit(5);
       
        res.json({
            game,
            topClans,
            tournaments,
            guides,
            popularStreamers,
            news,
            stats: {
                totalPlayers: await UserGameStats.countDocuments({ game: game._id }),
                activeClans: await Clan.countDocuments({ games: game._id }),
                totalMatches: await MatchHistory.countDocuments({ game: game._id }),
                liveStreams: await Streaming.countDocuments({ game: game._id, isLive: true })
            }
        });
       
    } catch (error) {
        console.error('Get game full details error:', error);
        res.status(500).json({ error: 'Failed to fetch game details' });
    }
});
// Get Tournament Details
app.get('/api/tournaments/:id/details', async (req, res) => {
    try {
        const tournament = await Tournament.findById(req.params.id)
            .populate('game', 'title coverImage')
            .populate('organizer', 'username avatar')
            .populate('participants.user', 'username avatar');
       
        if (!tournament) {
            return res.status(404).json({ error: 'Tournament not found' });
        }
       
        // Get tournament matches
        const matches = await MatchHistory.find({ tournament: tournament._id })
            .populate('players.user', 'username avatar')
            .sort({ recordedAt: -1 });
       
        // Get tournament standings (simple based on participants)
        const standings = tournament.participants.map((p, index) => ({
            position: index + 1,
            user: p.user,
            status: p.status,
            registeredAt: p.registeredAt
        }));
       
        res.json({
            tournament,
            matches,
            standings,
            stats: {
                totalMatches: matches.length,
                registeredParticipants: tournament.currentParticipants,
                prizePool: tournament.prizePool
            }
        });
       
    } catch (error) {
        console.error('Get tournament details error:', error);
        res.status(500).json({ error: 'Failed to fetch tournament details' });
    }
});
// Stream Search and Filter
app.get('/api/streams/search', async (req, res) => {
    try {
        const {
            query = '',
            game = '',
            minViewers = 0,
            maxViewers = 1000000,
            sort = 'viewers',
            page = 1,
            limit = 20
        } = req.query;
       
        const skip = (page - 1) * limit;
       
        let filter = { isLive: true };
       
        if (query) {
            filter.$or = [
                { title: { $regex: query, $options: 'i' } },
                { 'user.username': { $regex: query, $options: 'i' } }
            ];
        }
       
        if (game) filter.game = game;
       
        filter.viewers = { $gte: parseInt(minViewers), $lte: parseInt(maxViewers) };
       
        const streams = await Streaming.find(filter)
            .populate('user', 'username avatar gamingProfile.title')
            .populate('game', 'title')
            .sort({ [sort]: -1 })
            .skip(skip)
            .limit(parseInt(limit));
           
        const total = await Streaming.countDocuments(filter);
       
        res.json({
            streams,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
       
    } catch (error) {
        console.error('Search streams error:', error);
        res.status(500).json({ error: 'Failed to search streams' });
    }
});
// Update Stream Viewer Count (simulated)
app.post('/api/streams/:id/view', async (req, res) => {
    try {
        const stream = await Streaming.findById(req.params.id);
       
        if (!stream || !stream.isLive) {
            return res.status(404).json({ error: 'Live stream not found' });
        }
       
        // Simulate viewer fluctuation
        const change = Math.floor(Math.random() * 10) - 3; // -3 to +6
        stream.viewers = Math.max(0, stream.viewers + change);
       
        await stream.save();
       
        res.json({
            viewers: stream.viewers
        });
       
    } catch (error) {
        console.error('Update stream viewers error:', error);
        res.status(500).json({ error: 'Failed to update viewer count' });
    }
});
// Get User's Stream Stats
app.get('/api/user/stream-stats', authenticateToken, async (req, res) => {
    try {
        const streams = await Streaming.find({ user: req.user._id }).sort({ startedAt: -1 });
       
        let totalHours = 0;
        streams.forEach(stream => {
            if (stream.startedAt) {
                const endTime = stream.isLive ? new Date() : stream.startedAt; // approximate
                totalHours += (endTime - new Date(stream.startedAt)) / (1000 * 60 * 60);
            }
        });
       
        const stats = {
            totalStreams: streams.length,
            totalHoursStreamed: totalHours.toFixed(1),
            averageViewers: streams.length > 0 
                ? Math.round(streams.reduce((sum, s) => sum + s.viewers, 0) / streams.length)
                : 0,
            peakViewers: streams.length > 0 
                ? Math.max(...streams.map(s => s.viewers))
                : 0,
            currentLive: streams.some(s => s.isLive)
        };
       
        res.json(stats);
       
    } catch (error) {
        console.error('Get stream stats error:', error);
        res.status(500).json({ error: 'Failed to fetch stream stats' });
    }
});
// Admin: Create Game
app.post('/api/admin/games', authenticateToken, requireAdmin, upload.single('coverImage'), async (req, res) => {
    try {
        const {
            title,
            description,
            genre,
            platform,
            developer,
            publisher,
            releaseDate,
            rating
        } = req.body;

        let coverImageUrl = req.body.coverImage;
        if (req.file) {
            coverImageUrl = await uploadToCloudinary(req.file);
        } else if (coverImageUrl && coverImageUrl.startsWith('data:')) {
            coverImageUrl = await uploadToCloudinary(coverImageUrl);
        }
       
        const game = new Game({
            title,
            description,
            genre: genre ? JSON.parse(genre) : [],
            platform: platform ? JSON.parse(platform) : [],
            coverImage: coverImageUrl,
            developer,
            publisher,
            releaseDate,
            rating: rating || 0
        });
       
        await game.save();
       
        res.status(201).json({
            message: 'Game created successfully',
            game
        });
       
    } catch (error) {
        console.error('Create game error:', error);
        res.status(500).json({ error: 'Failed to create game' });
    }
});
// Admin: Update Game
app.put('/api/admin/games/:id', authenticateToken, requireAdmin, upload.single('coverImage'), async (req, res) => {
    try {
        const game = await Game.findById(req.params.id);
        if (!game) {
            return res.status(404).json({ error: 'Game not found' });
        }

        const updates = req.body;
        if (req.file) {
            updates.coverImage = await uploadToCloudinary(req.file);
        } else if (req.body.coverImage && req.body.coverImage.startsWith('data:')) {
            updates.coverImage = await uploadToCloudinary(req.body.coverImage);
        }

        if (updates.genre) updates.genre = JSON.parse(updates.genre);
        if (updates.platform) updates.platform = JSON.parse(updates.platform);

        Object.assign(game, updates);
        await game.save();
       
        res.json({
            message: 'Game updated successfully',
            game
        });
       
    } catch (error) {
        console.error('Update game error:', error);
        res.status(500).json({ error: 'Failed to update game' });
    }
});
// Admin: Create Achievement
app.post('/api/admin/achievements', authenticateToken, requireAdmin, upload.single('icon'), async (req, res) => {
    try {
        const {
            name,
            description,
            points,
            rarity,
            game,
            requirements
        } = req.body;

        let iconUrl = req.body.icon;
        if (req.file) {
            iconUrl = await uploadToCloudinary(req.file);
        } else if (iconUrl && iconUrl.startsWith('data:')) {
            iconUrl = await uploadToCloudinary(iconUrl);
        }
       
        const achievement = new Achievement({
            name,
            description,
            icon: iconUrl,
            points,
            rarity,
            game: game || null,
            requirements: requirements ? JSON.parse(requirements) : {}
        });
       
        await achievement.save();
       
        res.status(201).json({
            message: 'Achievement created successfully',
            achievement
        });
       
    } catch (error) {
        console.error('Create achievement error:', error);
        res.status(500).json({ error: 'Failed to create achievement' });
    }
});
// Site Statistics
app.get('/api/stats/site', async (req, res) => {
    try {
        const [
            userCount,
            gameCount,
            clanCount,
            tournamentCount,
            activeStreams,
            totalMatches,
            totalPosts
        ] = await Promise.all([
            User.countDocuments(),
            Game.countDocuments(),
            Clan.countDocuments(),
            Tournament.countDocuments({ status: { $in: ['upcoming', 'ongoing'] } }),
            Streaming.countDocuments({ isLive: true }),
            MatchHistory.countDocuments(),
            Content.countDocuments()
        ]);
       
        res.json({
            users: userCount,
            games: gameCount,
            clans: clanCount,
            activeTournaments: tournamentCount,
            liveStreams: activeStreams,
            matchesPlayed: totalMatches,
            posts: totalPosts
        });
       
    } catch (error) {
        console.error('Get site stats error:', error);
        res.status(500).json({ error: 'Failed to fetch site statistics' });
    }
});
// User Activity Feed
app.get('/api/user/activity', authenticateToken, async (req, res) => {
    try {
        const userId = req.user._id;
        const { page = 1, limit = 20 } = req.query;
        const skip = (page - 1) * limit;
       
        // Get user's friends
        const friends = await Friend.find({
            $or: [
                { user: userId, status: 'accepted' },
                { friend: userId, status: 'accepted' }
            ]
        });
       
        const friendIds = friends.map(f => 
            f.user.toString() === userId.toString() ? f.friend : f.user
        );
        friendIds.push(userId); // Include own activity
       
        // Recent posts
        const posts = await Content.find({ createdBy: { $in: friendIds } })
            .populate('createdBy', 'username avatar')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit);
       
        // Recent achievements
        const achievements = await Achievement.find({
            'unlockedBy.user': { $in: friendIds },
            'unlockedBy.unlockedAt': { $gte: new Date(Date.now() - 7*24*60*60*1000) } // last week
        })
        .populate('unlockedBy.user', 'username avatar')
        .populate('game', 'title')
        .sort({ 'unlockedBy.unlockedAt': -1 })
        .limit(10);
       
        // Recent matches
        const matches = await MatchHistory.find({
            'players.user': { $in: friendIds },
            recordedAt: { $gte: new Date(Date.now() - 3*24*60*60*1000) } // last 3 days
        })
        .populate('players.user', 'username')
        .populate('game', 'title')
        .sort({ recordedAt: -1 })
        .limit(10);
       
        const activityFeed = [
            ...posts.map(p => ({ type: 'post', data: p, timestamp: p.createdAt })),
            ...achievements.map(a => ({ 
                type: 'achievement', 
                data: { user: a.unlockedBy.find(u => friendIds.includes(u.user.toString())), achievement: a },
                timestamp: a.unlockedBy.find(u => friendIds.includes(u.user.toString())).unlockedAt 
            })),
            ...matches.map(m => ({ type: 'match', data: m, timestamp: m.recordedAt }))
        ]
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, limit);
       
        res.json(activityFeed);
       
    } catch (error) {
        console.error('Get activity feed error:', error);
        res.status(500).json({ error: 'Failed to fetch activity feed' });
    }
});

// Get tournament details with participants
app.get('/api/tournaments/:id/details', async (req, res) => {
    try {
        const tournament = await Tournament.findById(req.params.id)
            .populate('game', 'title coverImage')
            .populate('organizer', 'username avatar')
            .populate('participants.user', 'username avatar');
        
        if (!tournament) {
            return res.status(404).json({ error: 'Tournament not found' });
        }
        
        // Get tournament matches
        const matches = await MatchHistory.find({ tournament: tournament._id })
            .populate('players.user', 'username avatar')
            .sort({ recordedAt: -1 });
        
        res.json({
            tournament,
            matches,
            participants: tournament.participants
        });
        
    } catch (error) {
        console.error('Get tournament details error:', error);
        res.status(500).json({ error: 'Failed to fetch tournament details' });
    }
});

// Get tournament by ID (simple version)
app.get('/api/tournaments/:id', async (req, res) => {
    try {
        const tournament = await Tournament.findById(req.params.id)
            .populate('game', 'title coverImage')
            .populate('organizer', 'username avatar');
        
        if (!tournament) {
            return res.status(404).json({ error: 'Tournament not found' });
        }
        
        res.json(tournament);
        
    } catch (error) {
        console.error('Get tournament error:', error);
        res.status(500).json({ error: 'Failed to fetch tournament' });
    }
});

// Register for tournament (already exists, but verify it works)
app.post('/api/tournaments/:id/register', authenticateToken, async (req, res) => {
    try {
        const tournament = await Tournament.findById(req.params.id);
        
        if (!tournament) {
            return res.status(404).json({ error: 'Tournament not found' });
        }
        
        if (tournament.status !== 'upcoming') {
            return res.status(400).json({ error: 'Tournament registration closed' });
        }
        
        if (tournament.currentParticipants >= tournament.maxParticipants) {
            return res.status(400).json({ error: 'Tournament is full' });
        }
        
        // Check if already registered
        const isRegistered = tournament.participants.some(p =>
            p.user.toString() === req.user._id.toString()
        );
        
        if (isRegistered) {
            return res.status(409).json({ error: 'Already registered for this tournament' });
        }
        
        // Check registration deadline
        if (tournament.registrationDeadline && new Date() > new Date(tournament.registrationDeadline)) {
            return res.status(400).json({ error: 'Registration deadline has passed' });
        }
        
        tournament.participants.push({
            user: req.user._id,
            team: req.body.team || undefined,
            registeredAt: new Date(),
            status: 'registered'
        });
        
        tournament.currentParticipants += 1;
        
        await tournament.save();
        
        // Create notification
        const notification = new Notification({
            user: req.user._id,
            type: 'tournament_invite',
            title: 'Tournament Registration',
            message: `You've successfully registered for ${tournament.title}`,
            data: { tournamentId: tournament._id }
        });
        
        await notification.save();
        
        res.json({
            message: 'Registered for tournament successfully',
            tournament
        });
        
    } catch (error) {
        console.error('Tournament registration error:', error);
        res.status(500).json({ error: 'Failed to register for tournament' });
    }
});

// Leave tournament
app.post('/api/tournaments/:id/leave', authenticateToken, async (req, res) => {
    try {
        const tournament = await Tournament.findById(req.params.id);
        
        if (!tournament) {
            return res.status(404).json({ error: 'Tournament not found' });
        }
        
        // Find participant index
        const participantIndex = tournament.participants.findIndex(p =>
            p.user.toString() === req.user._id.toString()
        );
        
        if (participantIndex === -1) {
            return res.status(404).json({ error: 'You are not registered for this tournament' });
        }
        
        // Remove participant
        tournament.participants.splice(participantIndex, 1);
        tournament.currentParticipants -= 1;
        
        await tournament.save();
        
        res.json({
            message: 'Left tournament successfully'
        });
        
    } catch (error) {
        console.error('Leave tournament error:', error);
        res.status(500).json({ error: 'Failed to leave tournament' });
    }
});

// Admin uchun view statistikasi
app.get('/api/admin/content/:id/views', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const content = await Content.findById(req.params.id)
            .select('views viewedBy dailyViews');
        
        if (!content) {
            return res.status(404).json({ error: 'Content not found' });
        }
        
        // Unique views (soniya 24 soat ichida)
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const uniqueViews24h = content.viewedBy.filter(view => 
            new Date(view.timestamp) > oneDayAgo
        ).length;
        
        // Daily views trend
        const last7Days = content.dailyViews.slice(-7);
        
        res.json({
            totalViews: content.views,
            uniqueViews24h,
            dailyViews: content.dailyViews,
            last7Days,
            viewedByCount: content.viewedBy.length
        });
        
    } catch (error) {
        console.error('View analytics error:', error);
        res.status(500).json({ error: 'Failed to fetch view analytics' });
    }
});

// Unique view bilan ko'rish sonini oshirish
app.post('/api/content/:id/view', async (req, res) => {
    try {
        const content = await Content.findById(req.params.id);
        
        if (!content) {
            return res.status(404).json({ error: 'Content not found' });
        }
        
        const ip = req.ip || req.headers['x-forwarded-for'] || req.connection.remoteAddress;
        const userAgent = req.headers['user-agent'];
        const now = new Date();
        
        // Check if this IP has viewed in the last 24 hours
        const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const hasViewed = content.viewedBy.some(view => 
            view.ip === ip && 
            new Date(view.timestamp) > oneDayAgo
        );
        
        if (!hasViewed) {
            content.views += 1;
            
            // Track unique view
            content.viewedBy.push({
                ip,
                userAgent,
                timestamp: now
            });
            
            // Keep only last 1000 unique views
            if (content.viewedBy.length > 1000) {
                content.viewedBy = content.viewedBy.slice(-1000);
            }
            
            // Update daily views
            const today = now.toISOString().split('T')[0];
            const dailyViewIndex = content.dailyViews.findIndex(dv => dv.date === today);
            
            if (dailyViewIndex > -1) {
                content.dailyViews[dailyViewIndex].count += 1;
            } else {
                content.dailyViews.push({
                    date: today,
                    count: 1
                });
                
                // Keep only last 30 days
                if (content.dailyViews.length > 30) {
                    content.dailyViews = content.dailyViews.slice(-30);
                }
            }
            
            await content.save();
        }
        
        res.json({ 
            views: content.views,
            isUnique: !hasViewed
        });
        
    } catch (error) {
        console.error('View increment error:', error);
        res.status(500).json({ error: 'Failed to update views' });
    }
});

// Initialize sample achievements
async function initializeSampleAchievements() {
    try {
        const games = await Game.find().limit(3);
        if (games.length === 0) return;
       
        const sampleAchievements = [
            {
                name: "First Win",
                description: "Win your first ranked match",
                icon: "https://cdn-icons-png.flaticon.com/512/2583/2583344.png",
                points: 50,
                rarity: "Common",
                game: games[0]._id,
                requirements: { wins: 1 }
            },
            {
                name: "Sharpshooter",
                description: "Achieve 80% accuracy in a match",
                icon: "https://cdn-icons-png.flaticon.com/512/3096/3096673.png",
                points: 200,
                rarity: "Rare",
                game: games[0]._id,
                requirements: { accuracy: 80 }
            },
            {
                name: "Dedicated Player",
                description: "Play 100 hours",
                icon: "https://cdn-icons-png.flaticon.com/512/1042/1042339.png",
                points: 500,
                rarity: "Epic",
                requirements: { playTime: 100 }
            }
        ];
       
        for (const ach of sampleAchievements) {
            const exists = await Achievement.findOne({ name: ach.name });
            if (!exists) {
                await Achievement.create(ach);
            }
        }
       
        console.log('✅ Sample achievements initialized');
       
    } catch (error) {
        console.error('Error initializing achievements:', error);
    }
}
// Call initialization functions
initializeDefaultGames();
initializeSampleAchievements();

// Barcha static fayllarni oxirida xizmat qilish
app.use(express.static(path.join(__dirname, 'public')));

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: 'Route not found' });
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error(err.stack);
   
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'File too large. Maximum size is 10MB' });
        }
        return res.status(400).json({ error: 'File upload error: ' + err.message });
    }
   
    res.status(500).json({
        error: process.env.NODE_ENV === 'production'
            ? 'Internal server error'
            : err.message
    });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`🌐 Environment: ${process.env.NODE_ENV || 'development'}`);
});