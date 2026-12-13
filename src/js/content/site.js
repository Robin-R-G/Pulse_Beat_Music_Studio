// Words for the landing page and the Get started page. When the app changes, change it here.
// {{term}} links a word to the glossary. `guide` is the id of the guide entry that explains more.

export const PATH = [
  ['Start a song', 'Give it a name. Pick a speed and a key, or leave both for later.', 'course-1'],
  ['Add sound', 'Record your voice or guitar, play an instrument, or begin with a ready-made loop.', 'course-2'],
  ['Arrange it', 'Move parts along a timeline. Cut, copy and repeat until it feels like a song.', 'course-5'],
  ['Mix it', 'Set how loud each part is and where it sits from left to right.', 'course-6'],
  ['Master it', 'Adjust the tone and loudness of the whole song, and compare before and after.', 'course-8'],
  ['Export it', 'Save it as a sound file you can play or send anywhere.', 'course-9'],
];

/** [group title, sentence, [[icon, name, benefit, guide entry], ...]] */
export const TOOLS = [
  ['Get sound in', 'Start from your own playing, or from nothing at all.', [
    ['mic', 'Recording', 'Sing or play into a microphone, with a count-in to get ready. If the page closes mid-take, what you recorded so far is offered back.', 'record'],
    ['synth', 'Instruments', 'Pianos, basses, strings and more. Play them with the mouse, your computer keys or a {{midi|MIDI}} keyboard.', 'instrument'],
    ['drums', 'Beats', 'Tap pads, or switch hits on and off in a grid. No drumming needed.', 'beat'],
    ['sampler', 'Sampler', 'Load any sound onto a pad and play it. Doors, claps and voices all count.', 'sampler'],
    ['sounds', 'Sound library', 'Loops that follow your tempo and key. Open one and change any note.', 'sounds'],
    ['import', 'Import', 'Bring in recordings and {{midi|MIDI}} files you already have.', 'import'],
  ]],
  ['Shape it', 'Fix what went wrong, then add character.', [
    ['edit', 'Note editor', 'See notes as blocks. Drag them higher, longer or earlier.', 'editor'],
    ['fx', 'Effects', 'Put a voice in a hall, warm up a guitar or add echo. Each one has an off switch, so you can compare.', 'effects'],
    ['audio', 'Vocal tools', 'Turn down background noise, move one wrong note or add harmonies to your own voice.', 'vocals'],
    ['perform', 'Perform', 'Takes a plain melody and plays it with more feeling. It follows musical rules, and you can edit every note.', 'perform'],
    ['convert', 'Convert', 'Hum an idea and get notes, or split a recording into rough parts.', 'convert'],
    ['lyrics', 'Lyrics', 'Keep the words beside the music.', 'lyrics'],
  ]],
  ['Finish it', 'Make the parts work together, then send the song out.', [
    ['mixer', 'Mixer', 'A slider for each part. Getting this right matters more than any effect.', 'mixer'],
    ['auto', 'AutoMix', 'Measures your tracks and suggests a balance. Nothing changes until you agree.', 'automix'],
    ['master', 'Mastering', '{{mastering|Final touches}} for the whole song. Compares both versions equally loud, so you judge the sound and not the volume.', 'mastering'],
    ['right', 'Export', 'Full-quality WAV, or a smaller file where your browser can make one. Also one file for each track.', 'export'],
  ]],
];

/** What to know before starting. Keep this true: it describes storage, recording and limits. */
export const FACTS = [
  ['Songs stay on this computer', 'They are saved in this browser only. There is no account, no cloud copy and no sync with your phone. If you clear the browser\'s data they are gone, so export what matters.', 'saving'],
  ['The microphone waits for you', 'Pulse Beat asks for it only when you press a recording button. Recordings stay here too, unless you connect an outside service yourself.', 'record'],
  ['Helpers, not magic', 'Perform, AutoMix and the splitting tool follow rules and measurements. They give you a starting point, and you decide.', 'missing'],
  ['What it does not do', 'No MP3 export, no plug-ins and no publishing. The guide has the full list.', 'missing'],
];

/** Get started. `open` is what app.js does with the new song; `lesson` runs when the studio opens. */
export const STARTS = [
  {
    id: 'audio', icon: 'mic', title: 'Record voice or guitar', line: 'You have something to sing or play.', lesson: 'record', go: 'Open with a recording track',
    next: ['The studio opens with an empty recording track.', 'Short steps show you how to choose a microphone and begin.', 'You press the red button when you are ready.'],
    note: 'Your browser asks for the microphone only when you press Record. Pulse Beat needs it to hear you, and the sound stays on this computer. Headphones help.',
  },
  {
    id: 'drums', icon: 'drums', title: 'Make a beat', line: 'You want a rhythm first. No experience needed.', lesson: 'beat', go: 'Open with a drum track',
    next: ['The studio opens with a drum track and pads you can click.', 'You open a grid and switch hits on and off.', 'Ready-made beats are there if you want a head start.'],
  },
  {
    id: 'synth', icon: 'synth', title: 'Play an instrument', line: 'You have a tune in your head.', lesson: 'keys', go: 'Open with an instrument',
    next: ['The studio opens with an instrument track and a piano keyboard.', 'You play with the mouse, your computer keys or a MIDI keyboard.', 'Press record to keep what you play, then fix notes afterwards.'],
  },
  {
    id: 'sampler', icon: 'sampler', title: 'Use the sampler', line: 'You collect sounds, or want to.', lesson: 'sampler', go: 'Open with a sampler',
    next: ['The studio opens with sixteen pads, filled with drum hits.', 'You can load your own sound files onto any pad.', 'Tap a rhythm and record it.'],
  },
  {
    id: 'import', icon: 'import', title: 'Import audio', line: 'You already have a recording or a MIDI file.', lesson: null, go: 'Choose files',
    next: ['You choose one or more files from this computer.', 'The studio opens with each one on its own track.', 'Your original files are not changed.'],
    note: 'Most browsers read WAV, MP3, OGG, FLAC, M4A and AAC. MIDI files become editable notes.',
  },
  {
    id: 'tour', icon: 'help', title: 'Show me around first', line: 'A short guided look before you begin.', lesson: 'tour', go: 'Open and look around',
    next: ['The studio opens with an empty song.', 'You are shown where things are, one at a time.', 'Leave the tour whenever you like. The song is yours to keep working on.'],
  },
];
