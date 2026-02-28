var express = require('express');
var app = express();
var session = require('express-session');
var conn = require('./dbConfig');
var bcrypt = require('bcrypt');

const multer = require('multer');
const path = require('path');

// Configure multer for photo uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, 'public/uploads/locations/');
  },
  filename: function (req, file, cb) {
  const ext = path.extname(file.originalname); 
  cb(null, file.fieldname + '-' + Date.now() + '-' + Math.round(Math.random() * 1E9) + ext);
  }
});

const upload = multer({ 
  storage: storage,
  limits: { 
    fileSize: 5 * 1024 * 1024,
    files: 5
}, 
  fileFilter: function (req, file, cb) {
    const filetypes = /jpeg|jpg|png|gif/;
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = filetypes.test(file.mimetype);
    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb('Error: Images only!');
    }
  }
});

function parsePhotos(rows) {
    return rows.map(row => {
        let photos;
        try { photos = JSON.parse(row.photos); } 
        catch (e) { photos = row.photos ? [row.photos] : []; }
        return { ...row, photos };
    });
}

app.set('view engine','ejs');

app.use(session({
    secret: 'yoursecret',
    resave: false,  // Changed from true to false
    saveUninitialized: false,  // Changed from true to false
    cookie: { 
        secure: false,
        maxAge: 1000 * 60 * 60 * 24  // 24 hours
    }
}));

app.use((req, res, next) => {
    res.locals.username = req.session.username || null;
    res.locals.loggedin = req.session.loggedin || false;
    res.locals.isAdmin = req.session.role === 'admin';  // navbar
    next();
});

app.use('/public', express.static('public'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/', function (req, res){
    res.render("home");
    });

app.get('/login', function(req, res) {
    res.render('login.ejs');            
});

app.get('/contactus', function(req, res) {
    if (req.session.loggedin) {
        conn.query('SELECT * FROM users WHERE username = ?', [req.session.username], function(err, results) {
            if (err) throw err;
            res.render('contactus', { user: results[0] });
        });
    } else {
        res.render('contactus', { user: {} });
    }
});

app.get('/favourite-places', (req, res) => {
  // Get filter parameters from query string
  const search = req.query.search || '';
  const region = req.query.region || '';
  const rating = req.query.rating || '';
  const submitted_by = req.query.submitted_by || '';

  // JOIN with users table to get username
  let sql = `SELECT fp.*, u.username 
             FROM \`favourite-places\` fp
             LEFT JOIN users u ON fp.submitted_by = u.id
             WHERE fp.status = 'approved'`;
  let params = [];

  if (search) {
    sql += ' AND fp.place LIKE ?';
    params.push('%' + search + '%');
  }

  if (region) {
    sql += ' AND fp.region = ?';
    params.push(region);
  }
  
  if (rating) {
    sql += ' AND fp.rating >= ?';
    params.push(rating);
  }

  if (submitted_by) {
    sql += ' AND u.username LIKE ?';
    params.push('%' + submitted_by + '%');
  }

  sql += ' ORDER BY fp.place ASC';
console.log('SQL:', sql);
  conn.query(sql, params, (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Error fetching locations');
    }

const locations = rows.map(row => {
    let photos;
    try {
        photos = JSON.parse(row.photos);
    } catch (e) {
        photos = row.photos ? [row.photos] : [];
    }
    return { ...row, photos };
});
    
    res.render('favourite-places', { 
      locations: locations,
      search: search,
      region: region,
      rating: rating,
      submitted_by: submitted_by
    });
  });
});

app.post('/auth', function(req, res) {
    let username = req.body.username;
    let password = req.body.password;
    if (username && password) {
        conn.query('SELECT * FROM users WHERE username = ? AND password = ?', [username, password],
            function(error, results, fields) {
                if (error) throw error;
                if (results.length > 0) {
                    req.session.loggedin = true;
                    req.session.username = username;
                    req.session.role = results[0]["role"];
                    req.session.userId = results[0]["id"];
                    console.log("role : " + req.session.role);
                    
                    if (req.session.role == 'admin') {
                      res.redirect('/adminOnly');
                    } else {
                      res.redirect('/membersOnly');
                    }
                    
                    } else {
                        res.send(`
                            <script>
                                alert('Incorrect Username and/or Password. You might want to try it again.');
                                window.location.href = '/login';
                            </script>
                        `);
                    }
                res.end();
            });
    } else {
        res.send('Please enter Username and Password!');
        res.end();
    }
});

//Users can access this if they are logged in
app.get('/membersOnly', function (req, res, next){
    if (req.session.loggedin) {
        conn.query('SELECT * FROM users WHERE username = ?', [req.session.username], function(err, results) {
            if (err) throw err;
            res.render('membersOnly', {
                username: req.session.username,
                firstname: results[0].firstname
            });
        });
    }
    else {
        res.redirect('/login');
    }
});

//Admin can access this if they are logged in
app.get('/adminOnly', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        // Get stats for admin dashboard
        const pendingQuery = "SELECT COUNT(*) as count FROM `favourite-places` WHERE status = 'pending'";
        const approvedQuery = "SELECT COUNT(*) as count FROM `favourite-places` WHERE status = 'approved'";
        const contactQuery = "SELECT COUNT(*) as count FROM `contactus`";
        const pendingCommentsQuery = "SELECT COUNT(*) as count FROM comments WHERE status = 'pending'";
        const approvedCommentsQuery = "SELECT COUNT(*) as count FROM comments WHERE status = 'approved'";
        
        conn.query(pendingQuery, (err1, pendingResult) => {
            if (err1) {
                console.error(err1);
                return res.status(500).send('Database error');
            }
            
            conn.query(approvedQuery, (err2, approvedResult) => {
                if (err2) {
                    console.error(err2);
                    return res.status(500).send('Database error');
                }
            conn.query(contactQuery, (err3, contactResult) => {
                if (err3) {
                    console.error(err3);
                    return res.status(500).send('Database error');
                }
                
            conn.query(pendingCommentsQuery, (err4, pendingCommentsResult) => {
                conn.query(approvedCommentsQuery, (err5, approvedCommentsResult) => {
                    res.render('adminOnly', {
                        username: req.session.username,
                        pendingCount: pendingResult[0].count,
                        approvedCount: approvedResult[0].count,
                        contactCount: contactResult[0].count,
                        pendingCommentsCount: pendingCommentsResult[0].count,
                        approvedCommentsCount: approvedCommentsResult[0].count
                    });
                });
            });
            });
        });
    });

    }
    else {
        res.redirect('/login');
    }
});

// ADMIN: View pending reviews
app.get('/admin/pending-reviews', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        const sql = `SELECT fp.*, u.username FROM \`favourite-places\` fp
                     LEFT JOIN users u ON fp.submitted_by = u.id
                     WHERE fp.status = 'pending' ORDER BY fp.place ASC`;
        
        conn.query(sql, (err, rows) => {
            if (err) {
                console.error(err);
                return res.status(500).send('Database error');
            }
            
            res.render('admin-pending-reviews', {
                username: req.session.username,
                locations: parsePhotos(rows)
            });
        });
    }
    else {
        res.redirect('/login');
    }
});

// ADMIN: Approve a review
app.post('/admin/approve/:id', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        const locationId = req.params.id;
        const adminUsername = req.session.username;
        
        const sql = `UPDATE \`favourite-places\` 
                     SET status = 'approved', 
                         reviewed_by = ?, 
                         review_date = NOW() 
                     WHERE id = ?`;
        
        conn.query(sql, [adminUsername, locationId], (err) => {
            if (err) {
                console.error(err);
                return res.status(500).send('Database error');
            }
            res.redirect('/admin/pending-reviews');
        });
    }
    else {
        res.redirect('/login');
    }
});

// ADMIN: Reject a review
app.post('/admin/reject/:id', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        const locationId = req.params.id;
        
        // Delete the review
        const sql = 'DELETE FROM `favourite-places` WHERE id = ?';
        
        conn.query(sql, [locationId], (err) => {
            if (err) {
                console.error(err);
                return res.status(500).send('Database error');
            }
            res.redirect('/admin/pending-reviews');
        });
    }
    else {
        res.redirect('/login');
    }
});

// ADMIN: View approved reviews
app.get('/admin/approved-reviews', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        const sql = `SELECT fp.*, u.username FROM \`favourite-places\` fp
                     LEFT JOIN users u ON fp.submitted_by = u.id
                     WHERE fp.status = 'approved' ORDER BY fp.place ASC`;
        
        conn.query(sql, (err, rows) => {
            if (err) {
                console.error(err);
                return res.status(500).send('Database error');
            }
            
            res.render('admin-approved-reviews', {
                username: req.session.username,
                locations: parsePhotos(rows)
            });
        });
    }
    else {
        res.redirect('/login');
    }
});

// ADMIN: View contact messages
app.get('/admin/contact-messages', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        const sql = "SELECT * FROM contactus ORDER BY created_at DESC";
        
        conn.query(sql, (err, rows) => {
            if (err) {
                console.error(err);
                return res.status(500).send('Database error');
            }
            
            res.render('admin-contact-messages', {
                username: req.session.username,
                messages: rows
            });
        });
    }
    else {
        res.redirect('/login');
    }
});

// ADMIN: Mark message as replied
app.post('/admin/message-replied/:id', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        const messageId = req.params.id;
        const adminUsername = req.session.username;
        
        const sql = `UPDATE contactus 
                     SET status = 'replied', 
                         replied_by = ?, 
                         reply_date = NOW() 
                     WHERE id = ?`;
        
        conn.query(sql, [adminUsername, messageId], (err) => {
            if (err) {
                console.error(err);
                return res.status(500).send('Database error');
            }
            res.redirect('/admin/contact-messages');
        });
    }
    else {
        res.redirect('/login');
    }
});

// ADMIN: Mark message as pending
app.post('/admin/message-pending/:id', function (req, res, next){
    if (req.session.loggedin && req.session.role === 'admin') {
        const messageId = req.params.id;
        
        const sql = `UPDATE contactus 
                     SET status = 'pending', 
                         replied_by = NULL, 
                         reply_date = NULL 
                     WHERE id = ?`;
        
        conn.query(sql, [messageId], (err) => {
            if (err) {
                console.error(err);
                return res.status(500).send('Database error');
            }
            res.redirect('/admin/contact-messages');
        });
    }
    else {
        res.redirect('/login');
    }
});

//Users can access this if they are logged in
app.get('/add-a-place', function (req, res, next){
    if (req.session.loggedin) {
        res.render('add-a-place');
    }
    else {
        res.send('Please log in to view this page!');
    }
});

// User Dashboard - User sees their own submissions and comments
app.get('/my-picks', function (req, res, next){
    if (req.session.loggedin) {
        const username = req.session.username;
        
        const sql = `SELECT fp.* FROM \`favourite-places\` fp
                     JOIN users u ON fp.submitted_by = u.id
                     WHERE u.username = ? 
                     ORDER BY fp.place ASC`;
        
        const commentSql = `SELECT c.*, fp.place 
                            FROM comments c
                            LEFT JOIN \`favourite-places\` fp ON c.location_id = fp.id
                            WHERE c.user_id = ?
                            ORDER BY c.created_at DESC`;
        
        conn.query(sql, [username], (err, rows) => {
            if (err) return res.status(500).send('Database error');
            
            conn.query(commentSql, [req.session.userId], (err, comments) => {
                if (err) return res.status(500).send('Database error');
                
                res.render('my-picks', {
                    username: username,
                    locations: parsePhotos(rows),
                    comments: comments
                });
            });
        });
    }
    else {
        res.redirect('/login');
    }
});

// Set status to 'pending' when user submits
app.post('/add-a-place', upload.array('photo',5), async (req, res) => {
  const { place, region, visit_date, rating, description } = req.body;
  if (!req.files || req.files.length === 0) {
    return res.status(400).send('At least one photo is required.');
  }
  const photos = JSON.stringify(req.files.map(f => '/public/uploads/locations/' + f.filename));
  
  console.log('Rating value:', rating); 

// Get username from session
  const sql = `INSERT INTO \`favourite-places\` 
    (place, region, visit_date, photos, rating, description, submitted_by, status) 
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`;

conn.query(sql, [place, region, visit_date, photos, rating, description, req.session.userId], (err) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Error saving location');
    }
    res.redirect('/favourite-places?submitted=true');
});
});

app.get('/greatwalks', function (req, res){
    conn.query("SELECT * FROM greatwalks", function (err, result) {
        if (err) throw err;
        console.log(result);
        res.render('greatwalks', { title: 'Great Walks of New Zealand', greatwalks: result});
    });
});

app.get('/auckland', function (req, res){
    res.render("auckland");
    });

app.get('/national-parks', function (req, res){
    res.render("national-parks");
    });

app.get('/aboutus', function (req, res){
    res.render("aboutus");
    });

app.get('/cities-and-towns', function (req, res){
    res.render("cities-and-towns");
    });

app.get('/glaciers', function (req, res){
    res.render("glaciers");
    });
    
app.get('/logout',(req,res) => {
    req.session.destroy();
    res.redirect('/');
});

app.get('/north-island', function (req, res){
    res.render("north-island");
    });

app.get('/south-island', function (req, res){
    res.render("south-island");
    });

const bodyParser = require('body-parser');
const mysql = require('mysql2');

app.set('view engine', 'ejs');
app.use(bodyParser.urlencoded({ extended: true }));


// Route to show register form
app.get('/register', (req, res) => {
  res.render('register'); // renders register.ejs
});

// Handle form submission
app.post('/register', (req, res) => {
  const { username, email, firstname, lastname, password } = req.body;
  const sql = "INSERT INTO users (username, email, firstname, lastname, password) VALUES (?, ?, ?,?,?)";
  conn.query(sql, [username, email, firstname, lastname, password], (err, result) => {
    if (err) {
      console.error(err);
      // An error message and redirect back
      req.session.message = { type: 'danger', text: 'Registration failed. Please try again.' };
      return res.redirect('/register');
    }

       // Success message
       req.session.message = { type: 'success', text: 'Your registration is successful!' };
       return res.redirect('/login');   // Redirect to Login page
  });
});

app.post('/contactus', (req, res) => {
  const { firstname, lastname, email, country, message } = req.body;
  console.log('Form data:', req.body);
  
  if (!country || !message) {
    return res.render('contactus', { error: 'All fields are required', user: null });  
  }

  //Update country to users table
  if (req.session.loggedin) {
    conn.query('UPDATE users SET country = ? WHERE username = ?', 
        [country, req.session.username], (err) => {
            if (err) console.error(err);
        });
  }

  const sql = req.session.loggedin
    ? `INSERT INTO contactus (user_id, firstname, lastname, email, country, message) 
       VALUES (
           (SELECT id FROM users WHERE username = ?),
           (SELECT firstname FROM users WHERE username = ?),
           (SELECT lastname FROM users WHERE username = ?),
           (SELECT email FROM users WHERE username = ?),
           ?, ?)`
    : `INSERT INTO contactus (firstname, lastname, email, country, message) 
       VALUES (?, ?, ?, ?, ?)`;
  
   const params = req.session.loggedin
    ? [req.session.username, req.session.username, req.session.username, req.session.username, country, message]
    : [firstname, lastname, email, country, message];
   
  conn.query(sql, params, (err) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Error saving submission');
    }
    res.redirect('/?success=true');
  });
});

app.get('/walks/:slug', (req, res, next) => {
  const allowed = new Set([
    'milford-track',
    'routeburn-track',
    'tongariro-northern-circuit',
    'whanganui-journey',
    'lake-waikaremoana-track',
    'abel-tasman-coast-track',
    'paparoa-track',
    'heaphy-track',
    'kepler-track',
    'tuatapere-hump-ridge-track',
    'rakiura-track'
  ]);

  const { slug } = req.params;
  if (!allowed.has(slug)) return next();

  res.render(`walks/${slug}`); // renders views/<slug>.ejs
});

app.listen(3000);
console.log('Node app is running on port 3000');

app.get('/profile/edit', function (req, res, next){
    if (req.session.loggedin) {
        // Get user info from database
        conn.query('SELECT * FROM users WHERE username = ?', [req.session.username],
            function(error, results, fields) {
                if (error) throw error;
                res.render('editProfile', { user: results[0] });
            });
    }
    else {
        res.redirect('/login');
    }
});

// Update profile
app.post('/profile/update', function (req, res, next){
    if (req.session.loggedin) {
        let { password, country } = req.body;

        conn.query('UPDATE users SET country = ? WHERE username = ?',
            [country, req.session.username], (err) => {
                if (err) throw err;
            });

        if (password) {
            conn.query('UPDATE users SET password = ? WHERE username = ?', 
                [password, req.session.username],
                function(error) {
                    if (error) throw error;
                    res.redirect('/membersOnly');
                });
        } else {
            res.redirect('/membersOnly');
        }
    }
    else {
        res.redirect('/login');
    }
});

app.get('/place/:id', (req, res) => {
    const locationId = req.params.id;

    const locationSql = `SELECT fp.*, u.username 
                         FROM \`favourite-places\` fp
                         LEFT JOIN users u ON fp.submitted_by = u.id
                         WHERE fp.id = ?`;

    conn.query(locationSql, [locationId], (err, locationRows) => {
        if (err) return res.status(500).send('Database error');

        const location = parsePhotos(locationRows)[0];

        const commentSql = `SELECT c.*, u.username 
                            FROM comments c
                            LEFT JOIN users u ON c.user_id = u.id
                            WHERE c.location_id = ? AND c.status = 'approved'
                            ORDER BY c.created_at DESC`;

        conn.query(commentSql, [locationId], (err, comments) => {
            if (err) return res.status(500).send('Database error');

            res.render('favourite-places-detail', { location, comments });
        });
    });
});

// Save a comment
app.post('/place/:id/comment', (req, res) => {
    if (!req.session.loggedin) return res.redirect('/login');

    const locationId = req.params.id;
    const comment = req.body.comment;

    const sql = `INSERT INTO comments (location_id, user_id, comment, status) 
                 VALUES (?, ?, ?, 'pending')`;

    conn.query(sql, [locationId, req.session.userId, comment], (err) => {
        if (err) return res.status(500).send('Database error');
        res.redirect('/place/' + locationId);
    });
});

// View pending comments
app.get('/admin/pending-comments', (req, res) => {
    if (!req.session.loggedin || req.session.role !== 'admin') return res.redirect('/login');

    const sql = `SELECT c.*, u.username, fp.place 
                 FROM comments c
                 LEFT JOIN users u ON c.user_id = u.id
                 LEFT JOIN \`favourite-places\` fp ON c.location_id = fp.id
                 WHERE c.status = 'pending'`;

    conn.query(sql, (err, comments) => {
        if (err) return res.status(500).send('Database error');
        res.render('admin-pending-comments', { comments });
    });
});

// Approve comment
app.post('/admin/comment-approve/:id', (req, res) => {
    if (!req.session.loggedin || req.session.role !== 'admin') return res.redirect('/login');
    conn.query("UPDATE comments SET status = 'approved' WHERE id = ?", [req.params.id], (err) => {
        if (err) return res.status(500).send('Database error');
        res.redirect('/admin/pending-comments');
    });
});

// Reject comment
app.post('/admin/comment-reject/:id', (req, res) => {
    if (!req.session.loggedin || req.session.role !== 'admin') return res.redirect('/login');
    conn.query("DELETE FROM comments WHERE id = ?", [req.params.id], (err) => {
        if (err) return res.status(500).send('Database error');
        res.redirect('/admin/pending-comments');
    });
});

app.get('/admin/approved-comments', (req, res) => {
    if (!req.session.loggedin || req.session.role !== 'admin') return res.redirect('/login');

    const sql = `SELECT c.*, u.username, fp.place 
                 FROM comments c
                 LEFT JOIN users u ON c.user_id = u.id
                 LEFT JOIN \`favourite-places\` fp ON c.location_id = fp.id
                 WHERE c.status = 'approved'`;

    conn.query(sql, (err, comments) => {
        if (err) return res.status(500).send('Database error');
        res.render('admin-approved-comments', { comments });
    });
});