## A TMW Console client

This is a simple one-file* script that connects to The Mana World (TMW), a free-to-play MMORPG (It's free as in freedom too) It allows the player to connect, move and chat. To have a complete game experience it's better to use a full client like Mana, Manaplus and  Manaverse.

*The only sound effect is in a separate file. However, the script can be run without it when muted. log file is generated in runtime, so it doesn't count.*

However, there are times where a simple console application can be more useful for some purposes.

### Logging to TMW.

You will need a valid TMW account to use the script. You can create one on the TMW home page:  
  
  https://www.themanaworld.org/
  
Make sure you create at least one character using one of the clients (Mana, Manaverse, Manaplus). Your credentials, including character selection are needed as constants at the beginning of the script:  
  
```  
const ACCOUNT_HOST = 'server.themanaworld.org';
const ACCOUNT_PORT = 6901;
const USERNAME = 'ur_login';
const PASSWORD = 'ur_passwd';
const TARGET_CHAR_SLOT = 0;  // Make sure you have a character.  

```

Other parameters will modify the behavior of the script, like log level or mute.

#### Chat commands

Just type some text to start chatting. Everyone nearby should be able to hear you. Commands let you perform actions or look around:

* /w [playername] [message] - Send a private message to a specific player.
* /emote [emotename| 1 byte number] - Display an emote. 
* /who - List the entities near you.
* /online - List all connected players.
* /where - Show your current position.
* /sit - Sit down.
* /stand - Stand up.
* /face [left|up|right|down] - face direction.
* /moveto [x] [y] - Move to the given coordinates on the map.
* /map - Draw a simple map showing the entities near you.
* /help - Show this list of commands.
* /quit or /exit - Exit the game.


#### TODO List

There are many things to do yet. Some of them would be:

* Translate comments to English. I've been using both english and spanish without paying attention to which language I was using.

* Improve on output coloring.

* Better format for level 0 logs (console output)

* Check whether it works on other platforms. I've only tested it on Linux, and android phones with acode's terminal using Node.js 24.xx.xx.

* Clean up the code. It really really needs it.

* Add an option not to store the log.
  (i.e. : const LOG_ACTIONS = true;)
* Input credentials in command line,

* Notify when you die and manage respawn...

* Fix the buggy move-attack option

* Review messages and log levels.

* Add a more comprehensive list of emotes / emoji

* Dialogs with npcs

* Pick up objects

* etc.

#### A word of warning

I don't really know what I'm doing. Much of the code is translated from existing clients, some of it was vibe-coded, and I only added what I needed to have some fun playing from a command prompt.
