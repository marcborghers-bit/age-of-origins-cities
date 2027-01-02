// The commands for the bot in Telegram, with what they do in every language: for the page, for /help and for the
// menu of Telegram. What happens with them: service/commands.js.
// [command, example, [English, German, French, Dutch, Italian, Spanish]]
export const COMMANDS = [
  ['status', '/status', ['Is the bot running, in which city, and what it did last', 'Läuft der Bot, in welcher Stadt, und was hat er zuletzt getan', 'Le bot tourne-t-il, dans quelle ville, et ce qu\'il a fait en dernier',
    'Draait de bot, in welke stad, en wat deed hij het laatst', 'Il bot è in funzione, in quale città, e cosa ha fatto per ultimo', 'Si el bot funciona, en qué ciudad, y qué hizo por último']],
  ['shield', '/shield Farm', ['Goes to that city at once and puts up a Peace Shield you already have, also while it is paused', 'Geht sofort in diese Stadt und aktiviert einen vorhandenen Friedensschild, auch während einer Pause', 'Va tout de suite dans cette ville et active un bouclier de paix que tu as déjà, même en pause',
    'Gaat meteen naar die stad en zet een vredesschild aan dat je al hebt, ook tijdens een pauze', 'Va subito in quella città e attiva uno scudo di pace che hai già, anche durante una pausa', 'Va enseguida a esa ciudad y activa un escudo de paz que ya tienes, también en pausa']],
  ['switch', '/switch Farm', ['Goes to that city now', 'Wechselt jetzt in diese Stadt', 'Passe maintenant à cette ville', 'Gaat nu naar die stad', 'Passa ora a quella città', 'Cambia ahora a esa ciudad']],
  ['pause', '/pause 1h Farm', ['Pauses a city, or all without a name; without a time until /resume. No shields are renewed meanwhile', 'Pausiert eine Stadt, ohne Namen alle; ohne Zeit bis /resume. Schilde werden solange nicht erneuert', 'Met une ville en pause, ou toutes sans nom ; sans durée jusqu\'à /resume. Les boucliers ne sont pas renouvelés pendant ce temps',
    'Pauzeert een stad, of zonder naam alle; zonder tijd tot /resume. Schilden worden dan niet vernieuwd', 'Mette in pausa una città, o tutte senza nome; senza durata fino a /resume. Intanto gli scudi non vengono rinnovati', 'Pausa una ciudad, o todas sin nombre; sin tiempo hasta /resume. Mientras tanto no se renuevan los escudos']],
  ['resume', '/resume Farm', ['Ends the pause of a city, or of all without a name', 'Beendet die Pause einer Stadt, ohne Namen aller', 'Termine la pause d\'une ville, ou de toutes sans nom', 'Beëindigt de pauze van een stad, of zonder naam van alle', 'Termina la pausa di una città, o di tutte senza nome', 'Termina la pausa de una ciudad, o de todas sin nombre']],
  ['report', '/report', ['Today so far: your daily goals and what is done', 'Heute bisher: deine Tagesziele und was erledigt ist', 'Aujourd\'hui jusqu\'ici : tes objectifs du jour et ce qui est fait', 'Vandaag tot nu toe: je dagdoelen en wat klaar is', 'Oggi finora: i tuoi obiettivi del giorno e cosa è fatto', 'Hoy hasta ahora: tus objetivos del día y lo que está hecho']],
  ['screenshot', '/screenshot', ['Sends a picture of the game as it is now', 'Schickt ein Bild vom Spiel, wie es jetzt ist', 'Envoie une image du jeu tel qu\'il est maintenant', 'Stuurt een foto van het spel zoals het nu is', 'Invia un\'immagine del gioco com\'è adesso', 'Envía una imagen del juego tal como está ahora']],
  ['settings', '/settings Farm', ['Lists all settings of a city, with the names for /on and /off', 'Zeigt alle Einstellungen einer Stadt, mit den Namen für /on und /off', 'Montre tous les réglages d\'une ville, avec les noms pour /on et /off', 'Toont alle instellingen van een stad, met de namen voor /on en /off', 'Mostra tutte le impostazioni di una città, con i nomi per /on e /off', 'Muestra todos los ajustes de una ciudad, con los nombres para /on y /off']],
  ['on', '/on antiques Farm', ['Switches something on in a city, or in all without a name', 'Schaltet etwas in einer Stadt ein, ohne Namen in allen', 'Active quelque chose dans une ville, ou dans toutes sans nom', 'Zet iets aan in een stad, of zonder naam in alle', 'Attiva qualcosa in una città, o in tutte senza nome', 'Activa algo en una ciudad, o en todas sin nombre']],
  ['off', '/off antiques Farm', ['Switches something off in a city, or in all without a name', 'Schaltet etwas in einer Stadt aus, ohne Namen in allen', 'Désactive quelque chose dans une ville, ou dans toutes sans nom', 'Zet iets uit in een stad, of zonder naam in alle', 'Disattiva qualcosa in una città, o in tutte senza nome', 'Desactiva algo en una ciudad, o en todas sin nombre']],
  ['help', '/help', ['Shows these commands', 'Zeigt diese Befehle', 'Montre ces commandes', 'Toont deze commando\'s', 'Mostra questi comandi', 'Muestra estos comandos']],
  ['stop', '/stop', ['No more messages here. The bot itself goes on', 'Keine Nachrichten mehr hier. Der Bot selbst macht weiter', 'Plus de messages ici. Le bot lui-même continue', 'Geen berichten meer hier. De bot zelf gaat door', 'Niente più messaggi qui. Il bot continua', 'No más mensajes aquí. El bot sigue funcionando']],
];
const LANGS = ['en', 'de', 'fr', 'nl', 'it', 'es'];
export const explain = (texts, lang) => texts[Math.max(0, LANGS.indexOf(lang))];

// Short names for /on and /off: the switches of schema.js. The names there work as well.
export const NAMES = {
  gather: 'task.gather', monsters: 'task.monsters', ruins: 'task.ruins_explore', rally: 'task.ruins_rally', train: 'task.recruit', heal: 'task.heal',
  collect: 'task.collect', harvest: 'task.harvest', market: 'task.market_sell', depot: 'task.depot_sale', ranking: 'task.ranking',
  login: 'task.daily_login', gifts: 'task.alliance_gifts', decoration: 'task.alliance_decoration', officer: 'task.officer_recruit', island: 'task.island_visit', antiques: 'task.antique_explore', irongrip: 'task.iron_grip', dinos: 'task.tyrannosaurus',
  allyhelp: 'task.alliance_help', donate: 'task.alliance_donate', institute: 'task.alliance_institute', zombie: 'task.elite_zombie',
  uranium: 'task.uranium', mining: 'task.deep_mining', troopshome: 'world_battle.troops_home', shield: 'task.shield', autoshield: 'task.attack_shield',
  elitewars: 'event_pause.elite_wars', doomarena: 'event_pause.doom_arena', uprise: 'event_pause.zombie_uprise', worldscan: 'world_scan.scan',
  dailygoals: 'gather.daily_goals', alliancemines: 'gather.prefer_alliance_mines', splittroops: 'gather.split_troops',
  monstergoal: 'monsters.daily_goal', fuel: 'monsters.use_items', speedups: 'recruit.speedups',
};
