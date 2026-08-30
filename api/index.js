const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const MONGODB_URI = process.env.MONGODB_URI;

let cachedDb = null;

async function connectToDatabase() {
  if (cachedDb) {
    console.log('Using cached database connection');
    return cachedDb;
  }

  if (!MONGODB_URI) {
    throw new Error('MONGODB_URI is not configured');
  }

  try {
    console.log('🔌 Connecting to MongoDB...');
    const conn = await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
      serverSelectionTimeoutMS: 5000,
    });
    cachedDb = conn;
    console.log('✅ MongoDB connected successfully!');
    return conn;
  } catch (error) {
    console.error('❌ MongoDB connection error:', error.message);
    throw error;
  }
}

// Student Schema
const studentSchema = new mongoose.Schema({
  team: { type: Number, required: true },
  roll: { type: String, required: true },
  name: { type: String, required: true },
  guide: { type: String, required: true },
  weeks: { type: mongoose.Schema.Types.Mixed, default: {} }
});

const Student = mongoose.models.Student || mongoose.model('Student', studentSchema);

async function getWeekNumbers() {
  const students = await Student.find();
  const weekSet = new Set();
  students.forEach(s => {
    Object.keys(s.weeks || {}).forEach(w => weekSet.add(Number(w)));
  });
  return Array.from(weekSet).sort((a, b) => a - b);
}

// ============= API ROUTES =============

// Home route
app.get('/', (req, res) => {
  res.json({
    message: '🚀 Project Tracker API is running!',
    endpoints: {
      health: '/api/health',
      data: '/api/data',
      seed: '/api/seed',
      teams: '/api/teams',
      weeks: '/api/weeks',
      toggle: '/api/teams/toggle (POST)',
      addWeek: '/api/weeks/add (POST)',
      deleteWeek: '/api/weeks/:week (DELETE)'
    }
  });
});

// Health check
app.get('/api/health', async (req, res) => {
  try {
    await connectToDatabase();
    res.json({ 
      status: 'ok', 
      timestamp: new Date().toISOString(),
      mongodb: 'connected'
    });
  } catch (error) {
    res.json({ 
      status: 'error', 
      mongodb: 'disconnected',
      error: error.message 
    });
  }
});

// Get all data
app.get('/api/data', async (req, res) => {
  try {
    await connectToDatabase();
    const teamsData = await Student.find();
    const weekNumbers = await getWeekNumbers();
    res.json({ teamsData, weekNumbers });
  } catch (error) {
    console.error('Error fetching data:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get teams data
app.get('/api/teams', async (req, res) => {
  try {
    await connectToDatabase();
    const teamsData = await Student.find();
    res.json(teamsData);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get week numbers
app.get('/api/weeks', async (req, res) => {
  try {
    await connectToDatabase();
    const weekNumbers = await getWeekNumbers();
    res.json(weekNumbers);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Toggle team week status
app.post('/api/teams/toggle', async (req, res) => {
  try {
    await connectToDatabase();
    const { teamId, week } = req.body;
    
    if (!teamId || week === undefined) {
      return res.status(400).json({ error: 'teamId and week are required' });
    }

    const students = await Student.find({ team: teamId });
    
    if (students.length === 0) {
      return res.status(404).json({ error: 'Team not found' });
    }

    const current = students.every(s => s.weeks && s.weeks[week] === true);
    
    await Student.updateMany(
      { team: teamId },
      { $set: { [`weeks.${week}`]: !current } }
    );

    res.json({ success: true, message: `Team ${teamId} week ${week} toggled to ${!current}` });
  } catch (error) {
    console.error('Error toggling team:', error);
    res.status(500).json({ error: error.message });
  }
});

// Add new week
app.post('/api/weeks/add', async (req, res) => {
  try {
    await connectToDatabase();
    const { week } = req.body;
    
    if (!week || week < 1) {
      return res.status(400).json({ error: 'Valid week number is required' });
    }

    const students = await Student.find();
    
    const weekExists = students.some(s => s.weeks && week in s.weeks);
    if (weekExists) {
      return res.status(400).json({ error: `Week ${week} already exists` });
    }

    await Student.updateMany(
      { [`weeks.${week}`]: { $exists: false } },
      { $set: { [`weeks.${week}`]: false } }
    );

    res.json({ success: true, message: `Week ${week} added successfully` });
  } catch (error) {
    console.error('Error adding week:', error);
    res.status(500).json({ error: error.message });
  }
});

// Delete week
app.delete('/api/weeks/:week', async (req, res) => {
  try {
    await connectToDatabase();
    const week = parseInt(req.params.week);
    
    if (!week) {
      return res.status(400).json({ error: 'Valid week number is required' });
    }

    const students = await Student.find();
    
    await Student.updateMany(
      { [`weeks.${week}`]: { $exists: true } },
      { $unset: { [`weeks.${week}`]: '' } }
    );

    res.json({ success: true, message: `Week ${week} deleted successfully` });
  } catch (error) {
    console.error('Error deleting week:', error);
    res.status(500).json({ error: error.message });
  }
});

// Seed the complete roster. Existing records are left unchanged so this can
// safely repair an earlier partial seed.
app.post('/api/seed', async (req, res) => {
  try {
    await connectToDatabase();

    const initialData = [
      { team: 1, roll: '23i301', name: 'ABARAJITHA S K', guide: 'Dr. B VINOTH KUMAR', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 1, roll: '23i321', name: 'G ASWATH RUPAN', guide: 'Dr. B VINOTH KUMAR', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 1, roll: '23i325', name: 'JEGADEESHWARI S', guide: 'Dr. B VINOTH KUMAR', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 1, roll: '23i348', name: 'S MAHADEVAN', guide: 'Dr. B VINOTH KUMAR', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 2, roll: '23i313', name: 'BRINDA P', guide: 'Dr. ML VALARMATHI', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 2, roll: '23i335', name: 'MUGESH', guide: 'Dr. ML VALARMATHI', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 2, roll: '23i331', name: 'MANIDHARINI V', guide: 'Dr. ML VALARMATHI', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 2, roll: '23i368', name: 'V SHALINI', guide: 'Dr. ML VALARMATHI', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 3, roll: '23i324', name: 'JAIDEV PRANAV S R', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 3, roll: '23i326', name: 'JENNIS CYNTHIA', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 3, roll: '23i352', name: 'SANTHIYA S', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 3, roll: '23i369', name: 'VARADHARAJ R', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 4, roll: '23i322', name: 'GIRISH ADHITHYA S B', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 4, roll: '23i334', name: 'MOUNIKA S S', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 4, roll: '23i353', name: 'SARANYA K', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 4, roll: '23i355', name: 'SATYA P', guide: 'Dr. K ANITHA KUMARI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 5, roll: '23i302', name: 'AFRINNISA R', guide: 'Dr. S SARATHAMBEKAI', weeks: {2:true,3:true} },
      { team: 5, roll: '23i314', name: 'C KAVIYA', guide: 'Dr. S SARATHAMBEKAI', weeks: {2:true,3:true} },
      { team: 5, roll: '23i339', name: 'NITHISH KRISHNA R S', guide: 'Dr. S SARATHAMBEKAI', weeks: {2:true,3:true} },
      { team: 5, roll: '23i345', name: 'RIGASWAR', guide: 'Dr. S SARATHAMBEKAI', weeks: {2:true,3:true} },
      { team: 6, roll: '23i354', name: 'SARANYA R', guide: 'Dr. S SARATHAMBEKAI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 6, roll: '23i340', name: 'P KAMALKANNAN THAKSHAYA', guide: 'Dr. S SARATHAMBEKAI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 6, roll: '23i329', name: 'KAVYA M', guide: 'Dr. S SARATHAMBEKAI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 6, roll: '23i359', name: 'SHREAYAA JAGANATHAN', guide: 'Dr. S SARATHAMBEKAI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 7, roll: '23i323', name: 'INDUVADANA M D', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 7, roll: '23i330', name: 'KRIYASINI R', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 7, roll: '23i305', name: 'ALWIN ANTHONY A', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 7, roll: '23i362', name: 'SOMA PRASANTH R', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 8, roll: '23i308', name: 'ARULPRASATH V', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 8, roll: '23i365', name: 'SRIRAM', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 8, roll: '23i364', name: 'SRINITHI R', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 8, roll: '241464', name: 'JAFER SATHIK B', guide: 'Dr. R SENTHIL PRABHA', weeks: {1:true,2:true,3:true} },
      { team: 9, roll: '23i333', name: 'MONIKA P', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 9, roll: '23i343', name: 'PRAVIN RAJA', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 9, roll: '23i366', name: 'SWETHA T', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 9, roll: '23i356', name: 'SELVA MITHRA S', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 10, roll: '23i307', name: 'ARCHANA K', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 10, roll: '23i310', name: 'ASWITHA R K', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 10, roll: '23i320', name: 'DHIVYADHARSHINI K', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 10, roll: '23i363', name: 'SRIJA C', guide: 'Dr. T VAIRAM', weeks: {1:true,2:true,3:true,4:true,9:true} },
      { team: 11, roll: '23i316', name: 'DEEPAK G T', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 11, roll: '23i370', name: 'VASANTH L', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 11, roll: '23i374', name: 'VISHAL M', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 11, roll: '23i372', name: 'VIJAYARAJ P', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 12, roll: '23i311', name: 'ATHITHIYA A', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 12, roll: '23i361', name: 'SIDDHAARTH S', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 12, roll: '23i337', name: 'MUKARAM AHAMED U', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 12, roll: '23i304', name: 'AKASH V S', guide: 'Dr. N HEMA PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 13, roll: '23i317', name: 'DEEPIKA B', guide: 'Dr. S SHYMALA GOWRI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 13, roll: '23i350', name: 'SAKTHI SREE J', guide: 'Dr. S SHYMALA GOWRI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 13, roll: '241463', name: 'GOKUL KANNAN G', guide: 'Dr. S SHYMALA GOWRI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 13, roll: '241461', name: 'ARDHANARIESWARAR A', guide: 'Dr. S SHYMALA GOWRI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 14, roll: '23i332', name: 'MOHAMMED IRFAN A', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 14, roll: '23i336', name: 'MUHAMMED LUQMAN QURESHI', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 14, roll: '23i351', name: 'SANGAVI', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 14, roll: '241465', name: 'JAYANI V S', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 15, roll: '23i342', name: 'PRANAV A', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 15, roll: '23i328', name: 'KARTHIKEYAN K M', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 15, roll: '23i338', name: 'MURUGAN S', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 15, roll: '23i345', name: 'RAKSHITHA P', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 15, roll: '23i341', name: 'PADMAVATHI T', guide: 'Ms S PRIYA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 16, roll: '23i303', name: 'AHILESHA A S', guide: 'Dr. D DHARANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 16, roll: '23i315', name: 'CHANDRU K', guide: 'Dr. D DHARANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 16, roll: '23i367', name: 'SYED WASIQ HUSSAIN', guide: 'Dr. D DHARANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 16, roll: '23i373', name: 'VIPIN KARTHIC S', guide: 'Dr. D DHARANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 17, roll: '23i344', name: 'PREETHI R', guide: 'Ms E RAMAKALAIVANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 17, roll: '23i318', name: 'DEEPTHI S', guide: 'Ms E RAMAKALAIVANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 17, roll: '23i357', name: 'SELVIN PRATHAP M S', guide: 'Ms E RAMAKALAIVANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 17, roll: '241467', name: 'MEIANANDHAN A', guide: 'Ms E RAMAKALAIVANI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 18, roll: '23i312', name: 'BHARATHI V', guide: 'Ms P SHRUTHI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 18, roll: '23i349', name: 'SADHAN KUMAR C', guide: 'Ms P SHRUTHI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 18, roll: '23i371', name: 'VENKATESH A', guide: 'Ms P SHRUTHI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 18, roll: '23i375', name: 'YUGENDHARAN A M', guide: 'Ms P SHRUTHI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 18, roll: '241466', name: 'MADHAN M', guide: 'Ms P SHRUTHI', weeks: {1:true,2:true,3:true,4:true} },
      { team: 19, roll: '23i309', name: 'ARUN V', guide: 'Ms G SUGUNA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 19, roll: '23i346', name: 'RAMANA T', guide: 'Ms G SUGUNA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 19, roll: '23i358', name: 'SHERUN KISHORE K', guide: 'Ms G SUGUNA', weeks: {1:true,2:true,3:true,4:true} },
      { team: 19, roll: '23i319', name: 'DHANUSIYAA M', guide: 'Ms G SUGUNA', weeks: {1:true,2:true,3:true,4:true} }
    ];

    const existingStudents = await Student.find({}, { team: 1, roll: 1, _id: 0 });
    const existingKeys = new Set(existingStudents.map(student => `${student.team}:${student.roll}`));
    const missingData = initialData.filter(student => !existingKeys.has(`${student.team}:${student.roll}`));
    if (missingData.length > 0) await Student.insertMany(missingData);
    res.json({ success: true, added: missingData.length, message: `Complete roster ready: ${initialData.length} students across 19 teams.` });
  } catch (error) {
    console.error('Error seeding data:', error);
    res.status(500).json({ error: error.message });
  }
});

if (require.main === module) {
  const PORT = process.env.PORT || 3001;
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Health check: http://localhost:${PORT}/api/health`);
  });
}

module.exports = app;