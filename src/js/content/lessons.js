// The beginner course and the short lessons, as data. learn/coach.js runs them inside the studio.
//
// Lesson: id, group, title, what, why, steps, practice, undo, guide (entry id), tab (tool it teaches),
//         needs: 'track', 'sound', 'notes' or 'audio' when it needs something to work on
// Step:   text, at (what to point at), tab (panel to open first), and how the app sees that it was done:
//         when(studio) becomes true, or watch(studio) returns something new. Both are optional.
//
// at:  '@Name' a control by the name on screen, '#Title' a card by its heading, or a CSS selector.
//      'a | b' takes b when a is not there.
// [[Label]] and {{term}} work as in guide.js.

export const LESSON_GROUPS = [
  ['course', 'Beginner course', 'Nine short lessons that take you from an empty song to a finished file.'],
  ['add', 'Add sound', 'Get something to work with onto the timeline.'],
  ['arrange', 'Arrange and edit', 'Move, cut and write.'],
  ['shape', 'Shape the sound', 'Effects, voices and converting.'],
  ['finish', 'Balance and finish', 'Mix, master and compare.'],
];

const tabOpen = id => s => s.panelOpen && s.tab === id;
const clips = s => s.project.tracks.reduce((n, t) => n + t.clips.length, 0);
const layout = s => JSON.stringify(s.project.tracks.map(t => t.clips.map(c => [c.start, c.len ?? c.dur, c.offset])));
const notes = s => JSON.stringify(s.editor.clip?.notes ?? null);
const chain = s => JSON.stringify(s.track?.fx.chain ?? null);
const playing = s => s.engine.playing;
const selected = s => s.sel.size > 0;

export const TOUR = {
  id: 'tour', group: null, title: 'Look around the studio', guide: 'navigate',
  what: 'A quick look at where everything is. Nothing in your song changes.',
  steps: [
    { text: 'This is the studio. Everything here belongs to one song. Its name is at the top; click it at any time to rename it.', at: '.song-name' },
    { text: 'Your work saves by itself, in this browser on this computer. This text tells you when it is done.', at: '.status' },
    { text: 'The big area is the timeline. Time runs from left to right, and each row is a {{track}}, such as your voice or the drums.', at: '.timeline' },
    { text: 'Add a track here. You choose whether it is for recording, an instrument, drums or a sampler.', at: '.corner .btn' },
    { text: 'Play, record and repeat a section from here. The space bar also plays and pauses.', at: '.pill.transport' },
    { text: 'Set the speed, how beats are counted and the key. The click button is a {{metronome}}.', at: '.pill' },
    { text: 'Undo takes back your last change, up to 100 steps. Beside it are tools to cut, copy and delete clips.', at: '.tb.left' },
    { text: 'These tabs open the tools, such as Effects, Mixer and Mastering. They work on the track you selected.', at: '.tabs' },
    { text: 'Sounds has loops and drum hits to start with. Press the play button beside one to hear it.', at: '.sounds-tab' },
    { text: 'When you are done, Export writes the song to a sound file.', at: '@Export' },
    { text: 'Help explains the tool you have open and has a lesson for each of them. That is the whole tour. Start with a sound you like, or with the first lesson of the course.', at: '@Help' },
  ],
};

export const LESSONS = [
  // ── Beginner course ────────────────────────────────────────────────
  {
    id: 'course-1', group: 'course', title: 'Start a song and choose a tempo and key', guide: 'setup',
    what: 'Sets the speed of the song and the family of notes it uses.',
    why: 'Loops and instruments follow these settings. Choosing them first saves work later.',
    steps: [
      { text: 'This is your song. Click its name if you want to call it something else.', at: '.song-name' },
      { text: 'Type a speed in the [[BPM]] box and press Enter. Try 90 for something relaxed or 120 for something lively.', at: '@Tempo in BPM', watch: s => s.project.bpm },
      { text: 'Choose a [[Key]]. Any will do. If you sing, pick one that is comfortable for your voice.', at: '@Key', watch: s => s.project.key.root },
      { text: 'Choose a [[Scale]]. Try [[Major]] for a brighter feel or [[Minor]] for a darker one.', at: '@Scale', watch: s => s.project.key.scale },
      { text: 'Press [[Metronome (M)]] to switch on the click. You hear it when the song plays. Press it again to switch it off.', at: '@Metronome', watch: s => s.engine.metronome },
      { text: 'Look here: your changes are already saved. There is no save button to remember.', at: '.status' },
    ],
    practice: 'Think of a song you like and tap your foot to it. Is it faster or slower than your number? Adjust the tempo until it matches.',
    undo: 'Press [[Undo (Ctrl+Z)]] to go back to the old tempo or key.',
  },
  {
    id: 'course-2', group: 'course', title: 'Add a sound', guide: 'sounds',
    what: 'Puts a first loop into the song from the built-in library.',
    why: 'It is easier to make music when something is already playing.',
    steps: [
      { text: 'Press [[Sounds]] to open the library.', at: '.sounds-tab', when: s => s.soundsOpen },
      { text: 'Choose [[Beats]] to see only drum loops.', at: '.chips', when: s => s.soundsOpen && s.sounds.kind === 'Beats' },
      { text: 'Press the play button beside a beat to preview it. Try a few. They play at your tempo.', at: '.sound .play', when: s => !!s.sounds.playing },
      { text: 'Press the plus beside the one you like. It appears on the timeline on its own track.', at: '.sound > .icon-btn', watch: clips },
      { text: 'This block is a {{clip}}. It holds the beat you added.', at: '.clip.sel | .clip' },
    ],
    practice: 'Press Space and listen to it once. If you would rather record, do the lesson "Record your voice or guitar" instead of this one.',
    undo: 'Press [[Undo (Ctrl+Z)]] to remove the loop and try another.',
  },
  {
    id: 'course-3', group: 'course', title: 'Play, stop and move around', guide: 'transport', needs: 'sound',
    what: 'Plays the song and takes you to any point in it.',
    why: 'You will do this hundreds of times, so it should feel easy.',
    steps: [
      { text: 'Press [[Play]], or the space bar.', at: '.play-btn', when: playing },
      { text: 'Watch the thin line move. That is the {{playhead}}. The clock shows the time, then the bar and beat.', at: '.clock' },
      { text: 'Press the same button, or Space, to pause.', at: '.play-btn', when: s => !playing(s) },
      { text: 'Click anywhere on the numbers along the top to jump there.', at: '.ruler', watch: s => s.engine.position() },
      { text: 'Press this to go back to the beginning.', at: '@Stop and return to start', when: s => !playing(s) && s.engine.beat === 0 },
      { text: 'Use the plus and minus to see more detail or more of the song.', at: '@Zoom in', watch: s => s.timeline.ppb },
    ],
    practice: 'Drag along the very top edge of the ruler to mark two bars, then press Play. The section repeats until you press Loop again.',
    undo: 'Moving around changes nothing in your song, so there is nothing to undo.',
  },
  {
    id: 'course-4', group: 'course', title: 'Add a second part and understand tracks', guide: 'tracks', needs: 'sound',
    what: 'Gives the song another layer on its own {{track}}.',
    why: 'Separate tracks let you change the bass without touching the drums.',
    steps: [
      { text: 'Make sure [[Sounds]] is open and choose [[Bass]] or [[Chords]].', at: '.sounds-tab', when: s => s.soundsOpen && ['Bass', 'Chords'].includes(s.sounds.kind) },
      { text: 'Go to the start of the song, so that both parts begin together.', at: '@Stop and return to start', when: s => s.engine.beat === 0 },
      { text: 'Press the plus beside a sound you like. It gets a new track.', at: '.sound > .icon-btn', watch: s => s.project.tracks.length },
      { text: 'Press Play. Both tracks play at the same time.', at: '.play-btn', when: playing },
      { text: 'Press [[M]] on a track to silence it, and again to bring it back.', at: '.head .muted', watch: s => s.project.tracks.map(t => t.muted).join() },
      { text: 'Press [[S]] to hear only that track. Press it again to hear everything.', at: '.head .soloed', watch: s => s.project.tracks.map(t => t.soloed).join() },
    ],
    practice: 'Click a track name and type what it is, such as "Bass". Names help once there are many tracks.',
    undo: '[[Undo (Ctrl+Z)]] removes the new track. A track you delete by mistake comes back the same way.',
  },
  {
    id: 'course-5', group: 'course', title: 'Make an edit, then undo it', guide: 'clips', needs: 'sound',
    what: 'Cuts, copies and removes {{clip|clips}}.',
    why: 'This is how a short loop becomes a whole song. Knowing that you can undo makes it safe to try.',
    steps: [
      { text: 'Click a clip to select it. It gets a white outline.', at: '.clip', when: selected },
      { text: 'Press [[Duplicate (Ctrl+D)]]. A copy appears right after it. The button is grey when no clip is selected.', at: '@Duplicate', watch: clips },
      { text: 'Drag the copy to the right and let go.', at: '.clip.sel', watch: layout },
      { text: 'Now press [[Undo (Ctrl+Z)]]. The clip goes back to where it was.', at: '@Undo', watch: s => s.historyAt },
      { text: 'Press [[Redo (Ctrl+Y)]] to move it again.', at: '@Redo', watch: s => s.historyAt },
    ],
    practice: 'Click the ruler in the middle of a clip and press S to split it. Delete one half, then undo until it is whole again.',
    undo: 'You can go back up to 100 steps, as long as the song stays open.',
  },
  {
    id: 'course-6', group: 'course', title: 'Adjust level and pan', guide: 'mixer', tab: 'mixer', needs: 'sound',
    what: 'Sets how loud each part is and where it sits between left and right.',
    why: 'This is the heart of {{mixing}}. When every part can be heard, the song already sounds better.',
    steps: [
      { text: 'Open [[Mixer]].', at: 'tab:mixer', when: tabOpen('mixer') },
      { text: 'Press Play and watch the meters move.', at: '.play-btn', when: playing },
      { text: 'Drag a tall slider down, then slowly up, until that part sits well with the others.', at: '.strip.sel .fader | .strip .fader', tab: 'mixer', watch: s => s.project.tracks.map(t => t.volume).join() },
      { text: 'Drag [[Pan]] to the side. The part moves to one ear. Double-click to centre it.', at: '.strip.sel .slider | .strip .slider', tab: 'mixer', watch: s => s.project.tracks.map(t => t.pan).join() },
      { text: 'This number is the loudest moment so far. If it turns red, turn the track down.', at: '.strip.sel .peak | .strip .peak', tab: 'mixer' },
    ],
    practice: 'Turn everything down. Bring up the most important part first, then add the others one by one.',
    undo: '[[Undo (Ctrl+Z)]] puts a slider back.',
  },
  {
    id: 'course-7', group: 'course', title: 'Add an effect and compare', guide: 'effects', tab: 'fx', needs: 'sound',
    what: 'Changes how a track sounds, for example by putting it in a room with {{reverb}}.',
    why: 'Comparing before and after tells you whether an effect really helps.',
    steps: [
      { text: 'Click the track you want to change, then open [[Effects]].', at: 'tab:fx', when: tabOpen('fx') },
      { text: 'Press this button to see all effects.', at: '.fx-add', tab: 'fx', when: s => !!document.querySelector('.fx-pick') || s.track?.fx.chain.length > 0 },
      { text: 'Choose [[Reverb]]. It is under Space.', at: '.fx-pick', watch: chain },
      { text: 'Press Play, then move [[Mix]]. More mix means a bigger room.', at: '.fx-card .fx-controls', tab: 'fx', watch: chain },
      { text: 'Turn the effect off and on with its switch while the song plays. That is your before and after.', at: '.fx-card .switch', tab: 'fx', watch: s => s.track?.fx.chain.map(f => f.on).join() },
    ],
    practice: 'Try a ready-made sound from the Preset list at the top of the panel. Then turn single effects off to hear what each one does.',
    undo: 'Press the cross on an effect to remove it, or [[Undo (Ctrl+Z)]] to bring back what was there.',
  },
  {
    id: 'course-8', group: 'course', title: 'Try mastering and compare', guide: 'mastering', tab: 'master', needs: 'sound',
    what: 'Adjusts the tone and loudness of the whole song at once.',
    why: 'It is the last step before a song leaves the studio. Comparing at the same loudness stops your ears from being fooled.',
    steps: [
      { text: 'Open [[Mastering]]. It takes the place of the timeline.', at: 'tab:master', when: tabOpen('master') },
      { text: 'Pick a starting point. Even Keel is a gentle one.', at: '.mastering .presets', tab: 'master', watch: s => JSON.stringify(s.mastering.draft ?? s.project.master.preset) },
      { text: 'Press Play.', at: '.play-btn', when: playing },
      { text: 'Switch between [[Original]] and [[Mastered]]. Leave [[Match loudness]] on, so you hear the difference in sound and not only in volume.', at: '.mastering .segmented', tab: 'master', watch: s => s.engine.graph.bypass },
      { text: 'Is it too strong? Turn [[Intensity]] down.', at: '@Intensity', tab: 'master', watch: s => s.mastering.settings.amount },
      { text: 'Press [[Apply]] to keep it, or [[Discard]] to leave the song as it was. Both are fine.', at: '.mastering .panel-bar', tab: 'master', when: s => !s.mastering.draft },
    ],
    practice: 'Try Daylight and then Ember. One is brighter, one is warmer. Which suits your song?',
    undo: 'Mastering never changes your tracks. [[Undo (Ctrl+Z)]] removes it after you applied it, and None turns it off.',
  },
  {
    id: 'course-9', group: 'course', title: 'Export your song', guide: 'export', needs: 'sound',
    what: 'Writes the song to a sound file.',
    why: 'You can play that file anywhere and send it to anyone. It is also your safety copy.',
    steps: [
      { text: 'Press [[Export]].', at: '@Export', when: () => !!document.querySelector('dialog[open] select[title="What to export"]') },
      { text: 'Leave [[What to export]] on the song. The other choices are the mix without mastering, and one file for each track.', at: '@What to export' },
      { text: 'WAV, 16-bit is a safe choice that plays everywhere. The smaller formats suit sending by message.', at: '@Format' },
      { text: 'Press Export in this window. When it is done, a list shows each file. Your browser puts it in its downloads folder.', at: 'dialog[open] footer .btn.primary', when: () => [...document.querySelectorAll('dialog[open] h2')].some(e => e.textContent === 'Export finished') },
    ],
    practice: 'Play the file on your phone, in headphones and on a speaker. Write down what you would change, then come back and change it.',
    undo: 'Exporting does not change the song. Delete the file if you do not want it and export again whenever you like.',
  },

  // ── Add sound ──────────────────────────────────────────────────────
  {
    id: 'record', group: 'add', title: 'Record your voice or guitar', guide: 'record',
    what: 'Captures your performance on an audio track.',
    why: 'Nothing makes a song yours like your own playing or singing.',
    steps: [
      { text: 'Press [[Add track]] and choose [[Voice/Audio]]. If you already have one, click it.', at: '.corner .btn', when: s => s.track?.type === 'audio' },
      { text: 'Put on headphones. Otherwise the microphone records the song as well as you.' },
      { text: 'Open [[Recording settings]] to choose your microphone. You can keep the count-in on: it gives you one bar to get ready.', at: '@Recording settings' },
      { text: 'Press [[Record (R)]]. The browser asks for the microphone the first time, because Pulse Beat cannot hear you without it. The sound stays on this computer.', at: '.rec-btn', when: s => !!s.recording },
      { text: 'Play or sing after the count-in. Press the red button or Space to stop.', at: '.rec-btn', when: s => !s.recording && s.project.tracks.some(t => t.type === 'audio' && t.clips.length) },
      { text: 'Your take is on the timeline. Go back to the start and listen.', at: '.clip.audio' },
    ],
    practice: 'Record ten seconds of humming. Then record it again a little closer to the microphone and compare.',
    undo: '[[Undo (Ctrl+Z)]] removes a take. If the page closes during a recording, Pulse Beat offers to recover it when you open the song again.',
  },
  {
    id: 'beat', group: 'add', title: 'Make a beat', guide: 'beat',
    what: 'Builds a drum pattern step by step.',
    why: 'You decide where every hit lands, with no drumming skills needed.',
    steps: [
      { text: 'Press [[Add track]] and choose [[Drums]].', at: '.corner .btn', when: s => s.track?.type === 'drums' },
      { text: 'Click the pads to hear the kit. You can change it under [[Sound]].', at: '.pads', tab: 'keys' },
      { text: 'Open [[Note editor]].', at: 'tab:editor', when: tabOpen('editor') },
      { text: 'Press [[New pattern]] if you see it. A grid appears, with one row for each drum.', at: '.panel-body', tab: 'editor', when: s => !!s.editor.surface?.isConnected },
      { text: 'Click squares to add hits. A common start: kick on beats 1 and 3, snare on 2 and 4.', at: '.note-scroll', tab: 'editor', watch: notes },
      { text: 'Press Play. Keep changing the pattern while it runs.', at: '.play-btn', when: playing },
    ],
    practice: 'Choose House from Beat presets, then take out one hit and add a clap.',
    undo: '[[Undo (Ctrl+Z)]] takes back each click, and brings your pattern back after a preset.',
  },
  {
    id: 'keys', group: 'add', title: 'Play and record an instrument', guide: 'instrument', tab: 'keys',
    what: 'Turns your mouse, computer keys or {{midi|MIDI}} keyboard into an instrument.',
    why: 'Playing is faster than drawing notes, and it feels more like music.',
    steps: [
      { text: 'Press [[Add track]] and choose [[Instrument]].', at: '.corner .btn', when: s => s.track?.type === 'synth' },
      { text: 'Choose a [[Sound]].', at: '@Sound', tab: 'keys', watch: s => s.track?.instrument },
      { text: 'Click the keys, or play with the letters shown on them.', at: '.piano', tab: 'keys', when: s => s.instrument.held.size > 0 },
      { text: 'Press [[Record (R)]], wait for the count-in and play something simple. Press the button again to stop.', at: '.rec-btn', watch: clips },
      { text: 'Open [[Note editor]] to see and fix what you played.', at: 'tab:editor', when: tabOpen('editor') },
    ],
    practice: 'Stay on the marked keys. They belong to your key, so it is hard to play a wrong note.',
    undo: '[[Undo (Ctrl+Z)]] removes the recording.',
  },
  {
    id: 'sampler', group: 'add', title: 'Put your own sound on a pad', guide: 'sampler',
    what: 'Makes any sound playable.',
    why: 'A clap in your kitchen can become the snare of your song.',
    steps: [
      { text: 'Press [[Add track]] and choose [[Sampler]].', at: '.corner .btn', when: s => s.track?.type === 'sampler' },
      { text: 'Click a pad to hear and select it. They start with drum hits.', at: '.pads.sampler', tab: 'keys' },
      { text: 'Press [[Load sample]] and choose a short sound file, or go on and use the sound that is there.', at: '@Load sample', tab: 'keys' },
      { text: 'Move [[Tune]] to make the sound higher or lower. Click the pad to hear it.', at: '@Tune', tab: 'keys', watch: s => JSON.stringify(s.track?.pads) },
      { text: 'Press [[Record (R)]] and tap a rhythm.', at: '.rec-btn', watch: clips },
    ],
    practice: 'Record a sound with your phone, send it to this computer and load it.',
    undo: '[[Undo (Ctrl+Z)]] brings back the sound that was on the pad.',
  },
  {
    id: 'sounds', group: 'add', title: 'Find a sound in the library', guide: 'sounds',
    what: 'Searches, previews and adds loops and single hits.',
    why: 'Every loop can be opened and changed note by note, so it does not have to stay as it is.',
    steps: [
      { text: 'Press [[Sounds]].', at: '.sounds-tab', when: s => s.soundsOpen },
      { text: 'Type a word, such as "piano" or "bass".', at: '@Search sounds', when: s => s.sounds.query.length > 1 },
      { text: 'Preview one with its play button.', at: '.sound .play', when: s => !!s.sounds.playing },
      { text: 'Press the plus to add it where the playhead is, or drag it onto the timeline.', at: '.sound > .icon-btn', watch: clips },
      { text: 'Double-click the new clip to open its notes.', at: '.clip.sel', when: tabOpen('editor') },
    ],
    practice: 'Add Late Night Keys and delete one note from each chord.',
    undo: '[[Undo (Ctrl+Z)]] removes the sound.',
  },
  {
    id: 'import', group: 'add', title: 'Bring in a file', guide: 'import',
    what: 'Puts a sound or {{midi|MIDI}} file from your computer on the timeline.',
    why: 'Work with recordings you already have.',
    steps: [
      { text: 'Click the ruler where the file should begin.', at: '.ruler' },
      { text: 'Press [[Import]] and choose a file. You can also drag files from a folder onto the timeline.', at: '@Import', watch: clips },
      { text: 'The file is now a clip on its own track. Drag it to move it and drag an edge to trim it.', at: '.clip.sel' },
    ],
    practice: 'If it has a steady beat, change the [[BPM]] until the bar lines match it.',
    undo: '[[Undo (Ctrl+Z)]] removes the clip. Your file is never changed.',
  },

  // ── Arrange and edit ───────────────────────────────────────────────
  {
    id: 'loop', group: 'arrange', title: 'Repeat a section', guide: 'navigate', needs: 'sound',
    what: 'Plays one part of the song over and over.',
    why: 'Good for practising, recording ideas and adjusting a sound while it plays.',
    steps: [
      { text: 'Drag along the very top edge of the ruler to mark a section.', at: '.ruler', watch: s => JSON.stringify(s.project.loop) },
      { text: 'Press Play. The marked section repeats.', at: '.play-btn', when: playing },
      { text: 'Press [[Loop (L)]] to switch repeating off and on.', at: '@Loop', watch: s => s.project.loop.on },
      { text: '[[Snap]] decides what the section lines up with. On narrow screens this menu is hidden.', at: '@Snap' },
    ],
    practice: 'Loop two bars and change an effect while they repeat.',
    undo: '[[Undo (Ctrl+Z)]] puts the loop back where it was.',
  },
  {
    id: 'trim', group: 'arrange', title: 'Trim, split and fade', guide: 'clips', needs: 'sound',
    what: 'Removes what you do not need from a {{clip}}.',
    why: 'Cut silence before the first word, or end a guitar without a click.',
    steps: [
      { text: 'Click a clip to select it.', at: '.clip', when: selected },
      { text: 'Drag its right edge to the left. The end is hidden, not deleted: drag it back to get it again.', at: '.clip.sel .trim.r', watch: layout },
      { text: 'Click the ruler so that the playhead is over the clip.', at: '.ruler', watch: s => s.engine.position() },
      { text: 'Press [[Split at playhead (S)]].', at: '@Split at playhead', watch: clips },
      { text: 'On recorded audio you also see two round handles in the upper corners. Drag them to fade in or out. Note patterns do not have them.', at: '.clip.sel' },
    ],
    practice: 'Split a loop in half and move the second half one bar later.',
    undo: '[[Undo (Ctrl+Z)]] joins a split clip again.',
  },
  {
    id: 'notes', group: 'arrange', title: 'Write a melody', guide: 'editor', tab: 'editor', needs: 'notes',
    what: 'Draws and changes notes by hand.',
    why: 'You can write music without playing an instrument.',
    steps: [
      { text: 'Open [[Note editor]]. It shows the pattern you selected.', at: 'tab:editor', when: tabOpen('editor') },
      { text: 'Tick this box to hide notes outside your key.', at: '.editor .check', tab: 'editor', watch: s => s.editor.fold },
      { text: 'Click an empty square to add a note. Keep dragging to make it longer.', at: '.note-scroll', tab: 'editor', watch: notes },
      { text: 'Drag a note to move it. Drag its right end to change the length.', at: '.note-scroll', tab: 'editor', watch: notes },
      { text: 'Right-click a note to remove it, or select it and press Delete.', at: '.note-scroll', tab: 'editor', watch: notes },
      { text: 'Press [[Quantize]] if notes are slightly off the beat. With nothing selected it works on all of them.', at: '@Quantize', tab: 'editor' },
    ],
    practice: 'Write four notes that go up, then four that come down. End on the home note of your key.',
    undo: '[[Undo (Ctrl+Z)]] takes back one edit at a time.',
  },
  {
    id: 'lyrics', group: 'arrange', title: 'Keep your words with the song', guide: 'lyrics', tab: 'lyrics',
    what: 'A page for lyrics, chords and reminders.',
    why: 'No more searching for the note on your phone.',
    steps: [
      { text: 'Open [[Lyrics]].', at: 'tab:lyrics', when: tabOpen('lyrics') },
      { text: 'Type a line. It is saved with the song.', at: '@Lyrics and notes', tab: 'lyrics', watch: s => s.project.lyrics },
    ],
    practice: 'Write down the one thing this song is about.',
    undo: 'Press Ctrl+Z while typing. The Undo button in the toolbar does not affect lyrics.',
  },

  // ── Shape the sound ────────────────────────────────────────────────
  {
    id: 'clean', group: 'shape', title: 'Clean up a recording', guide: 'vocals', tab: 'vocals', needs: 'audio',
    what: 'Turns down hiss, hum and room echo.',
    why: 'Most home recordings have some. Less noise makes every later step easier.',
    steps: [
      { text: 'Open [[Vocals]]. It starts on [[Clean up]].', at: 'tab:vocals', when: tabOpen('vocals') },
      { text: 'Raise [[Background noise]] a little. Half is a good start.', at: '@Background noise', tab: 'vocals', watch: s => JSON.stringify(s.vocals.amounts) },
      { text: 'Press [[Listen]] and switch between [[Original]] and [[Cleaned]].', at: '#Compare, then apply', tab: 'vocals', when: s => !!s.vocals.player },
      { text: 'If it sounds better, press [[Apply to clip]]. If the voice turns thin or watery, use less.', at: '@Apply to clip', tab: 'vocals' },
    ],
    practice: 'Push every control to the top once, to learn what too much sounds like. Then come back down.',
    undo: '[[Undo (Ctrl+Z)]] or [[Restore original recording]] brings the first recording back.',
  },
  {
    id: 'pitch', group: 'shape', title: 'Correct a note', guide: 'vocals', tab: 'vocals', needs: 'audio',
    what: 'Shows the notes in a recording so that you can move one.',
    why: 'Keep the take with the best feeling, even if one note missed.',
    steps: [
      { text: 'Open [[Vocals]] and choose [[Pitch editor]].', at: '.vocals .segmented', tab: 'vocals', when: s => s.tab === 'vocals' && s.vocals.view === 'pitch' },
      { text: 'Press [[Find the notes]]. It needs one clear voice or instrument.', at: '.vocals', tab: 'vocals', when: s => !!s.vocals.notes },
      { text: 'Drag a note up or down. Hold Alt for fine steps.', at: '.pitch-edit', tab: 'vocals', when: s => !!s.vocals.notes?.dirty },
      { text: 'Press [[Listen]] to compare, then [[Apply]] if you like it.', at: '.pitch-edit .panel-bar', tab: 'vocals' },
    ],
    practice: 'Try Half way before moving notes by hand. It is often enough.',
    undo: '[[Reset all]] puts every note back. [[Restore original recording]] removes applied edits.',
  },
  {
    id: 'harmony', group: 'shape', title: 'Sing with yourself', guide: 'vocals', tab: 'vocals', needs: 'audio',
    what: 'Makes extra voices that follow your melody in the key of the song.',
    why: 'One quiet harmony can lift a chorus.',
    steps: [
      { text: 'Check the [[Key]] and [[Scale]] in the toolbar. Harmonies follow them.', at: '@Key' },
      { text: 'Open [[Vocals]] and choose [[Harmonies]].', at: '.vocals .segmented', tab: 'vocals', when: s => s.tab === 'vocals' && s.vocals.view === 'harmony' },
      { text: 'Choose an [[Interval]]. Third above is a common start.', at: '#Part 1', tab: 'vocals' },
      { text: 'Press the Create button. Each part appears on its own track.', at: '#Create', tab: 'vocals', watch: s => s.project.tracks.length },
    ],
    practice: 'Turn the harmony down until you only notice it when it is gone.',
    undo: '[[Undo (Ctrl+Z)]] removes the new tracks. Your recording is not changed.',
  },
  {
    id: 'perform', group: 'shape', title: 'Give a melody more feeling', guide: 'perform', tab: 'perform', needs: 'notes',
    what: 'Plays your melody with changes in loudness, timing and pitch, on a new track.',
    why: 'A drawn melody can sound like a machine. This is a quick way to loosen it.',
    steps: [
      { text: 'Open [[Perform]]. It uses the note pattern you selected.', at: 'tab:perform', when: tabOpen('perform') },
      { text: 'Choose the [[Instrument]] that should play it.', at: '#2. Style', tab: 'perform', watch: s => s.perform.instrument },
      { text: 'Pick a feel, such as [[Lyrical]] or [[Relaxed]].', at: '#3. Expression', tab: 'perform', watch: s => JSON.stringify(s.perform.controls) },
      { text: 'Switch between [[Hear melody]] and [[Hear performance]].', at: '.perform .segmented', tab: 'perform', when: s => !!s.perform.playing },
      { text: 'Press [[Create track]]. Your melody stays where it is.', at: '@Create track', tab: 'perform', watch: s => s.project.tracks.length },
    ],
    practice: 'Press Another take a few times and keep the one that surprises you.',
    undo: '[[Undo (Ctrl+Z)]] removes the new track.',
  },
  {
    id: 'convert', group: 'shape', title: 'Turn a recording into notes', guide: 'convert', tab: 'convert', needs: 'audio',
    what: 'Finds the notes in a recording and writes them on an instrument track.',
    why: 'Hum an idea, then let a piano or bass play it.',
    steps: [
      { text: 'Open [[Convert]].', at: 'tab:convert', when: tabOpen('convert') },
      { text: 'Choose what is in the recording. For a hummed idea that is [[One note at a time]].', at: '#Audio to notes', tab: 'convert' },
      { text: 'Press [[Create note track]]. The result opens in the Note editor.', at: '@Create note track', tab: 'convert', watch: s => s.project.tracks.length },
      { text: 'Listen and correct wrong notes. A few are normal.', at: '.panel-body', when: tabOpen('editor') },
    ],
    practice: 'Change the sound of the new track under Instrument.',
    undo: '[[Undo (Ctrl+Z)]] removes the new track. Your recording stays.',
  },
  {
    id: 'stems', group: 'shape', title: 'Split a recording into parts', guide: 'convert', tab: 'convert', needs: 'audio',
    what: 'Separates vocals, drums, bass and other instruments onto their own tracks.',
    why: 'Useful for practising along and for sketches.',
    steps: [
      { text: 'Open [[Convert]] and find [[Stem separation]].', at: '#Stem separation', tab: 'convert' },
      { text: 'Tick the parts you want. The grey ones need a separation service, which Pulse Beat does not include.', at: '.stem-checks', tab: 'convert' },
      { text: 'Press [[Separate into tracks]]. This can take a while. You can cancel it.', at: '@Separate into tracks', tab: 'convert', watch: s => s.project.tracks.length },
      { text: 'Mute the original track and listen to the parts. Expect some sound to leak between them.', at: '.head .muted' },
    ],
    practice: 'Mute only the bass and play it yourself.',
    undo: '[[Undo (Ctrl+Z)]] removes the new tracks. The original is never changed.',
  },

  // ── Balance and finish ─────────────────────────────────────────────
  {
    id: 'automix', group: 'finish', title: 'Ask for a first balance', guide: 'automix', tab: 'automix', needs: 'sound',
    what: 'Measures the tracks and suggests levels and positions.',
    why: 'It gives you something to react to when you do not know where to begin.',
    steps: [
      { text: 'Open [[AutoMix]].', at: 'tab:automix', when: tabOpen('automix') },
      { text: 'Check what each track is and correct it if needed.', at: '.panel-body .cards', tab: 'automix' },
      { text: 'Choose a [[Style]] and press [[Suggest a full mix]].', at: '@Suggest a full mix', tab: 'automix', when: s => !!s.automix.draft },
      { text: 'Play the song and switch between [[Current mix]] and [[Suggested mix]].', at: '.panel-body .segmented', tab: 'automix', when: playing },
      { text: 'Press [[Apply]] to use it or [[Discard]] to keep your own.', at: '@Apply', tab: 'automix', when: s => !s.automix.draft },
    ],
    practice: 'Type "bring the bass down" and press Suggest this change.',
    undo: 'One [[Undo (Ctrl+Z)]] brings the whole old mix back.',
  },
  {
    id: 'reference', group: 'finish', title: 'Compare with a song you like', guide: 'mastering', tab: 'master', needs: 'sound',
    what: 'Measures another song next to yours and suggests settings.',
    why: 'Your ears get used to your own mix. A finished song shows where you stand.',
    steps: [
      { text: 'Open [[Mastering]] and find [[Reference track]].', at: '#Reference track', tab: 'master' },
      { text: 'Press [[Choose a song]] and pick a file. Pulse Beat then compares it with your mix by itself. If a song is already there, press [[Compare with my mix]]. The file stays on this computer and is not exported.', at: '#Reference track', tab: 'master', when: s => !!s.mastering.ref },
      { text: 'Read the differences. [[Preview these settings]] tries them without changing your song.', at: '#Reference track', tab: 'master' },
    ],
    practice: 'Listen to the reference first and say in one sentence what you like about its sound.',
    undo: '[[Discard]] drops the preview, and [[Remove]] takes the reference out of the song.',
  },
];

export const COURSE = LESSONS.filter(l => l.group === 'course');
export const lesson = id => id === TOUR.id ? TOUR : LESSONS.find(l => l.id === id);
export const lessonsForTab = tab => LESSONS.filter(l => l.tab === tab);
