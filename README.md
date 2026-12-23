# SoundNet

Send messages between two laptops using only sound. No Wi-Fi, no Bluetooth, no cable.

**[Open the online version](https://bhumika-1432006.github.io/soundnet/)**. Nothing to install.

Air is a bad network: it is noisy, it echoes and anyone can interrupt it. SoundNet builds the parts that make a bad network reliable, and shows each one working live. Clap during a message and you can watch the packet break, the CRC catch it, and the sender try again.

![A message arriving after a clap damaged one packet](docs/live.jpg)

## Run it

You need Windows and Java JDK 21 or newer ([Adoptium](https://adoptium.net)).

1. Download this repository.
2. Double-click `SoundNet.bat`. The dashboard opens at http://localhost:8095.

It uses no other libraries and works without the internet.

To run the checks:

```
.\SoundNet.bat test
node test/online.test.js
```

The second line checks the online version and needs Node.js.

To make a copy that runs on a laptop without Java, run `package.bat "C:\path\to\jdk"` and copy the whole `dist\SoundNet` folder.

## Two versions

| | Laptop | Online |
|---|---|---|
| Engine | Java, in `src/soundnet` | The same engine in JavaScript, in `web/engine.js` |
| Needs | Windows and Java | A current browser. The page itself loads from the internet |
| Sockets page | Real TCP and UDP sockets | Acted out, because web pages cannot open sockets |
| History | Saved in `results/transfers.csv` | Saved in the browser |

Sound stays on the device in both versions. The online version is published from `web` after every push.

## The pages

![The home page, showing a message as tones](docs/home.jpg)

| Page | What you can do |
|---|---|
| Home | Type a message and see and hear its tones |
| Live | Send messages between two stations, clap, and inspect every packet |
| Recordings | Save messages as audio files and read them back |
| Tones | Follow one letter from bits to two tones, and play them |
| Error check | Flip bits, follow the CRC-CCITT working, and try a million random packets |
| Two at once | CDMA with two senders |
| Routes | Move laptops around a hall and step through Bellman-Ford |
| Traffic | Pour bursts into a leaky bucket and see what gets through |
| Sockets | Send the same message over TCP and UDP sockets |
| Measure | Graph packets lost against noise |
| History | See and download every transfer, with a graph by distance |
| Viva | Practise 18 questions |

Routes, Traffic and Two at once are calculations. They do not play sound.

![Bellman-Ford finding a route between seven laptops](docs/routes.jpg)

## Use real sound

To test one laptop, open **Live**, choose **This device's speaker and mic**, allow the microphone and send a message. Set the volume to about 50%.

To use two devices:

1. Open SoundNet on both. Choose **Two devices, this one is A** on one and **this one is B** on the other.
2. Choose the same speed on both.
3. Set both speakers to about 70% and place the devices within a metre, facing each other.
4. Send a message.

If nothing arrives:

- Check that the speakers are not muted and no headphones are connected.
- Allow the page to use the microphone. The icon is beside the web address.
- Keep the SoundNet tab open and in front.
- Use Chrome or Edge. SoundNet asks the browser to turn off noise reduction, which removes the tones.
- Choose the **Careful** speed.

## Use recordings

The **Recordings** page needs no live speaker or microphone.

- **Make a recording:** type a message and save it as a WAV file, with noise or a clap if you want.
- **Upload a recording:** choose a WAV, MP3 or M4A file, such as one from a phone. SoundNet works out the speed, shows every packet and reads the message.
- **Try a sample:** four are included, and the `recordings` folder has more to upload. They were made with SoundNet's simulated air.

To try real sound, play a recording on the laptop, record it with a phone, and open the phone's file. Hold the phone close and turn off its noise reduction.

A recording is one-way, so nobody can ask for a damaged packet again. Say the message twice and the second copy fills the gap.

![A recording with one packet damaged by a clap](docs/recordings.jpg)

## How it works

```
text → packets → CRC → tones → speaker ))) air ))) mic → tones found → CRC check → text
                                   ← "got it" or "send again" ←
```

| Step | What happens | File |
|---|---|---|
| Packets | The message is split and numbered | `Frame.java` |
| Error detection | CRC-CCITT, 16 bits, generator 0x1021 | `Crc16.java` |
| Byte to sound | 4 bits choose one of 16 low tones, 4 bits choose one of 16 high tones | `Modem.java` |
| Finding a packet | A rising chirp marks the start | `Receiver.java` |
| Reliability | Stop-and-wait ARQ: ACK, NAK, timeout, random wait | `Station.java` |
| Simulated air | Noise, echo, distance, claps, whistles | `SimAir.java` |
| Recordings | Messages saved as audio files and read back | `Recording.java` |
| Real air | Speaker and microphone, through the browser | `RealAir.java`, `web/sound.js` |
| Routing | Bellman-Ford shortest paths | `BellmanFord.java` |
| Traffic shaping | Leaky bucket | `LeakyBucket.java` |
| Sockets | TCP and UDP client and server | `Sockets.java` |
| CDMA | Two senders at once with Walsh codes (calculated, not played) | `Cdma.java` |

Packet layout:

| Type and sender | Message id | Packet number | Total | Length | Data | CRC |
|---|---|---|---|---|---|---|
| 1 byte | 1 | 1 | 1 | 1 | 0 to 32 | 2 |

## Results in simulation

Percentage of packets lost, 200 packets per cell. Noise is measured relative to the signal, so 12 dB means the noise is about four times as strong as the signal.

| Noise above signal | Careful | Normal | Fast |
|---|---|---|---|
| 8 dB | 0% | 0% | 0% |
| 10 dB | 0% | 0% | 2% |
| 12 dB | 0% | 2% | 14% |
| 14 dB | 1% | 22% | 88% |
| 16 dB | 17% | 88% | 100% |
| 18 dB | 98% | 100% | 100% |

Longer tones collect more signal energy, so slower speeds survive more noise. Reproduce this on the **Measure** page.

![Packets lost against noise for three speeds](docs/measure.jpg)

## Link to the lab syllabus

| Experiment | Where it appears |
|---|---|
| 1, 2. Packets dropped | Noise and distance controls, Measure page |
| 6. CDMA | Two at once page |
| 7. CRC-CCITT | Every packet, and the Error check page |
| Bellman-Ford | Routes page |
| TCP and UDP sockets | Sockets page |
| Leaky bucket | Traffic page |

The [viva guide](docs/VIVA.md) has a demo order and likely questions.

## Limits

- It is slow: about 5 bytes a second at Normal speed once replies are counted.
- One packet is in the air at a time.
- Messages are not encrypted. Anyone nearby can record them.
