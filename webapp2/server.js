require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const { initializeKeycloak } = require('./config/keycloak');

const app = express();
const PORT = process.env.PORT || 3000;

// -----------------------------------------------------
// 1) Configuration du moteur de templates
// -----------------------------------------------------
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// -----------------------------------------------------
// 2) Trust proxy (important pour Caddy/GCP)
// -----------------------------------------------------
app.set('trust proxy', 1);

// -----------------------------------------------------
// 3) Middlewares globaux
// -----------------------------------------------------
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// -----------------------------------------------------
// 4) Session HTTP
// -----------------------------------------------------
app.use(session({
    secret: process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: true,          // HTTPS via Caddy
        httpOnly: true,
        maxAge: 3600000,       // 1 heure
        sameSite: 'lax',
        path: '/'
    }
}));

// Rendre l'utilisateur disponible dans toutes les vues
app.use((req, res, next) => {
    res.locals.user = req.session.userinfo || null;
    res.locals.isAuthenticated = !!req.session.tokenSet;
    next();
});

// -----------------------------------------------------
// 5) Initialisation Keycloak et démarrage
// -----------------------------------------------------
async function start() {
    try {
        // Attendre l'initialisation de Keycloak
        const keycloakClient = await initializeKeycloak();
        
        // Stocker le client pour utilisation dans les routes
        app.locals.keycloakClient = keycloakClient;

        // Charger les routes après l'initialisation
        const authRoutes = require('./routes/auth');
        const pageRoutes = require('./routes/pages');
        const deviceActivationRoutes = require('./routes/device-activation');

        app.use('/auth', authRoutes);
        app.use('/', deviceActivationRoutes);  // ← CHANGÉ de '/activate' à '/'
        app.use('/', pageRoutes);

        // Route de healthcheck
        app.get('/health', (req, res) => {
            res.json({
                status: 'OK',
                service: 'webapp',
                timestamp: new Date().toISOString()
            });
        });

        // Gestion 404
        app.use((req, res) => {
            res.status(404).render('pages/404', {
                title: 'Page non trouvée',
                message: 'La page que vous recherchez n\'existe pas ou a été déplacée.'
            });
        });

        // Gestionnaire d'erreurs global
        app.use((err, req, res, next) => {
            console.error('[Error]', err);
            res.status(err.status || 500).render('pages/error', {
                title: 'Erreur',
                message: err.message || 'Une erreur est survenue',
                error: process.env.NODE_ENV === 'development' ? err : {}
            });
        });

        // Démarrage du serveur HTTP (Caddy gère le HTTPS)
        app.listen(PORT, '0.0.0.0', () => {
            console.log('');
            console.log('==============================================');
            console.log('  WebApp démarrée');
            console.log('==============================================');
            console.log('  Port interne:', PORT);
            console.log('  App URL:', process.env.APP_URL);
            console.log('  Keycloak URL:', process.env.KEYCLOAK_URL);
            console.log('  Realm:', process.env.REALM);
            console.log('  Mode: HTTP (SSL géré par Caddy)');
            console.log('==============================================');
            console.log('');
        });

    } catch (error) {
        console.error('Erreur lors du démarrage de l\'application:', error);
        process.exit(1);
    }
}

start();
