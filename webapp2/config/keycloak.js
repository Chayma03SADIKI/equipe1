require('dotenv').config();
const { Issuer } = require('openid-client');

async function initializeKeycloak() {
    try {
        // URLs de configuration
        const keycloakInternalUrl = process.env.KEYCLOAK_INTERNAL_URL || process.env.KEYCLOAK_URL || 'http://localhost:8080';
        const keycloakPublicUrl = process.env.KEYCLOAK_URL || 'http://localhost:8080';
        const keycloakBaseUrl = `https://${process.env.KC_HOSTNAME || 'localhost:8080'}`;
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
        // TOUS les endpoints utilisent l'URL publique pour que l'issuer corresponde
        const correctedMetadata = {
            ...issuer.metadata,

            // Utiliser l'issuer public (celui que Keycloak retourne dans ses tokens)
            issuer: `${keycloakBaseUrl}/realms/${realm}`,

            // TOUS les endpoints utilisent l'URL publique (Caddy redirige en interne)
            authorization_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/auth`,
            end_session_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/logout`,
            token_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/token`,
            userinfo_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/userinfo`,
            revocation_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/revoke`,
            introspection_endpoint: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/token/introspect`,
            jwks_uri: `${keycloakPublicUrl}/realms/${realm}/protocol/openid-connect/certs`,
        };

        console.log('[Keycloak] Endpoints configures:');
        console.log('   - Issuer (validation):', correctedMetadata.issuer);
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
        console.log('   - URL base:', keycloakBaseUrl);
        console.log('   - URL interne:', keycloakInternalUrl);
        console.log('   - App URL:', appUrl);
        console.log('   - Client ID:', clientId);

        return keycloakClient;
    } catch (error) {
        console.error("[Keycloak] Erreur lors de l'initialisation:", error);
        throw error;
    }
}

module.exports = {
    initializeKeycloak
};
