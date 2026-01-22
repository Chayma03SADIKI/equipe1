require('dotenv').config();
const { Issuer } = require('openid-client');

async function initializeKeycloak() {
    try {
        // URLs de configuration
        const keycloakInternalUrl = process.env.KEYCLOAK_INTERNAL_URL || process.env.KEYCLOAK_URL || 'http://localhost:8080';
        const keycloakPublicUrl = process.env.KEYCLOAK_URL || 'http://localhost:8080';
        const appUrl = process.env.APP_URL || 'https://localhost:3000';
        
        const realm = process.env.REALM;
        const clientId = process.env.CLIENT_ID;
        const clientSecret = process.env.CLIENT_SECRET;
        const redirectUri = process.env.REDIRECT_URI || `${appUrl}/auth/callback`;

        if (!realm || !clientId || !redirectUri) {
            throw new Error("Configuration Keycloak manquante dans .env");
        }

        const issuerUrl = `${keycloakInternalUrl}/realms/${realm}`;
        console.log('[Keycloak] Decouverte de l\'issuer:', issuerUrl);

        // Discover depuis l'URL interne (fonctionne en Docker)
        const issuer = await Issuer.discover(issuerUrl);
        console.log('[Keycloak] Issuer decouvert:', issuer.metadata.issuer);

        // IMPORTANT: Construire les endpoints corrects
        // - Endpoints NAVIGATEUR (redirections) -> URL publique
        // - Endpoints SERVEUR (appels API) -> URL interne
        const correctedMetadata = {
            ...issuer.metadata,
            
            // Garder l'issuer original (pour validation des tokens)
            issuer: issuer.metadata.issuer,
            
            // Endpoints pour REDIRECTIONS NAVIGATEUR (URL publique)
            authorization_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/auth`,
            end_session_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/logout`,
            
            // Endpoints pour appels SERVEUR-A-SERVEUR (URL interne)
            token_endpoint: `${keycloakInternalUrl}/realms/${realm}/protocol/openid-connect/token`,
            userinfo_endpoint: `${keycloakInternalUrl}/realms/${realm}/protocol/openid-connect/userinfo`,
            revocation_endpoint: `${keycloakInternalUrl}/realms/${realm}/protocol/openid-connect/revoke`,
            introspection_endpoint: `${keycloakInternalUrl}/realms/${realm}/protocol/openid-connect/token/introspect`,
            jwks_uri: `${keycloakInternalUrl}/realms/${realm}/protocol/openid-connect/certs`,
        };

        console.log('[Keycloak] Endpoints configures:');
        console.log('   - Authorization (navigateur):', correctedMetadata.authorization_endpoint);
        console.log('   - End session (navigateur):', correctedMetadata.end_session_endpoint);
        console.log('   - Token (serveur):', correctedMetadata.token_endpoint);
        console.log('   - Userinfo (serveur):', correctedMetadata.userinfo_endpoint);

        // Creer un nouvel Issuer avec les metadonnees corrigees
        const correctedIssuer = new Issuer(correctedMetadata);

        const keycloakClient = new correctedIssuer.Client({
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uris: [redirectUri],
            response_types: ['code']
        });

        console.log('[Keycloak] Client OpenID Connect initialise');
        console.log('[Keycloak] Configuration:');
        console.log('   - URL publique:', keycloakPublicUrl);
        console.log('   - URL interne:', keycloakInternalUrl);
        console.log('   - App URL:', appUrl);
        console.log('   - Client ID:', clientId);
        console.log('   - Redirect URI:', redirectUri);

        return keycloakClient;
    } catch (error) {
        console.error("[Keycloak] Erreur lors de l'initialisation:", error);
        throw error;
    }
}

module.exports = {
    initializeKeycloak
};