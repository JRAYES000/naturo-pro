import { createRoot } from "react-dom/client";
import App, { preloadOpeningPage } from "./App";
import { bootUrl } from "./lib/boot-url";
import { styleReady } from "./lib/style-ready";
import "./index.css";

// L'espace privé utilise le hash routing (/#/app/agenda), les pages publiques une adresse
// propre (/, /p/marie-dupont). Un chemin privé tapé tel quel (/login) est donc converti avant
// le montage. `replaceState` et non `location.replace` : ce dernier recharge le document, ce
// que Google prenait pour une redirection.
const target = bootUrl(window.location);
if (target) history.replaceState(null, "", target);

// Thème clair par défaut : aucune classe posée ici. Le choix du compte vit côté serveur et
// s'applique une fois le profil chargé (AuthProvider).
const root = createRoot(document.getElementById("root")!);
Promise.allSettled([styleReady(window), preloadOpeningPage()]).then(() => root.render(<App />));
