# Voice pack helper

`phonemize.mjs` turns text into speech sounds with [eSpeak NG](https://github.com/espeak-ng/espeak-ng), so the
voices for replies in languages other than English can read them.

It is a separate program under **GPL-3.0-or-later** (see `COPYING` in this folder), because eSpeak NG is GPL.
The plugin itself is MIT: it never loads this file or eSpeak NG, it starts this program as its own process
and talks to it over stdin and stdout. eSpeak NG (the `espeak-ng` package, 1.0.2) is downloaded the first
time a reply in another language is read, into the plugin's cache folder, checked against its SHA-256.

Nothing here is used for English replies.
