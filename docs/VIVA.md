# Viva guide

## The one-minute explanation

> SoundNet sends messages between two laptops using only sound. Air is a terrible network: it is noisy, it echoes, and anyone can interrupt it. So I built the parts that make a bad network reliable: packets, CRC error detection, acknowledgements, resending and timeouts.

## Demo order

1. Stay on **Simulated air** and send a message. Point at the letters under the tones.
2. Send again and press **Clap** while a packet is in the air. It turns red, B asks for it again, and the message still arrives.
3. Select the red packet. Show the two CRC values that do not match, and the exact bytes that changed.
4. Open **Recordings** and play **Clap, said once**. The message has a gap. Play **Clap, said twice**: the repeat fills it.
5. Turn on airplane mode, switch to **Two devices**, and let the examiner type a message and clap.
6. Open **Two at once** and explain CDMA.
7. Show the graph on **Measure**.
8. If there is time, open **Error check**, **Routes**, **Traffic** or **Sockets** to show the lab programs. Let the examiner flip a bit or cut a link.

Practise with the questions on the **Viva** page first.

Always rehearse step 5 in the actual room. If real sound fails on the day, steps 1 to 4 show the same protocol code working.

## Likely questions

**How does a byte become sound?**
It is split into two groups of 4 bits. Each group picks one of 16 tones. One low tone (1500 to 2906 Hz) and one high tone (3000 to 4406 Hz) play together, like a phone keypad. This is called frequency shift keying (FSK).

**How does the receiver find the start of a packet?**
Each packet begins with a chirp, a tone that rises from 1500 to 4500 Hz. The receiver slides a copy of the chirp along the incoming sound and looks for a strong match (cross-correlation).

**How does it know which tone was played?**
The Goertzel algorithm measures the strength of one frequency. It runs for all 32 tones, and the strongest low and high tones win. The last byte still echoes in the room, so a tenth of its strength is taken off first.

**Why does the browser handle the microphone, not Java?**
Windows cleans up the microphone for speech and treats steady tones as noise, so Java received almost nothing. A browser can ask for the raw sound. The page sends it to Java, and Java does all the decoding.

**Is the online version the same program?**
It has the same pages. A website cannot run the Java program, so the engine is written again in JavaScript, and a test checks that it reads files made by Java. Its Sockets page is acted out. Show the laptop version for real sockets.

**Which CRC is it?**
CRC-CCITT, 16 bits, generator x^16 + x^12 + x^5 + 1 (0x1021), starting value 0xFFFF. See `Crc16.java`.

**Does CRC correct errors?**
No, it only detects them. Correction happens by sending the packet again. Correcting without resending needs a code such as Hamming or Reed-Solomon.

**Can CRC miss an error?**
Yes. It catches all single-bit errors and all bursts up to 16 bits. Random heavy damage slips through about once in 65,536 times.

**Which flow control is this?**
Stop-and-wait ARQ. The sender sends one packet and waits for the answer.

**Why not a sliding window?**
Sound is a shared, one-at-a-time medium. If both sides made sound together they would collide, so a window would gain little here.

**What if the ACK is lost?**
The sender times out and sends the packet again. The receiver sees the same packet number, does not store it twice, and repeats the ACK. That is why packets need numbers.

**What if both start talking at once?**
The packets collide and both are damaged or unanswered. Each side waits a random extra time before trying again. The range doubles after each failed try, up to 2 seconds, the same idea as Ethernet backoff.

**Which OSI layers did you build?**
Physical (tones), data link (framing, CRC, ARQ), and a small part of transport (splitting a message and putting it back in order).

**How is it like TCP and UDP?**
It has numbering, acknowledgements and resending like TCP. Without those it would behave like UDP.

**Why can a recording lose a packet when a live message does not?**
A recording is one-way. There is no ACK or NAK, so the only protection is to say the message more than once. UDP broadcasts have the same problem.

**Were the sample recordings made with a microphone?**
No. SoundNet made them with its simulated air. Say so if asked. A file recorded on a phone is real sound.

**Why is it so slow?**
Each symbol is kept long so that echoes fade and noise averages out. Normal speed is 48000 / 2048 = 23 bytes a second before headers, acknowledgements and waiting.

**What does CDMA have to do with it?**
It solves the sharing problem in another way: both sides may send together because their codes are orthogonal (multiply and add them and you get 0). That page is a calculation, not live sound. Say so if asked.

**How does Bellman-Ford work?**
Start with cost 0 for the source and infinity for the rest. In each round, check every link: if going through a neighbour is cheaper, use it. Stop when a round changes nothing. With n nodes, n - 1 rounds are always enough. See `BellmanFord.java`.

**Why is the link cost the distance squared?**
Sound energy spreads out and falls with the square of the distance. It also makes two short hops cheaper than one long one.

**Does SoundNet really relay messages between laptops?**
No. The Routes page calculates the path only. Real messages go directly from one laptop to the other.

**How does the leaky bucket work?**
Data enters at any rate, waits in a bucket of fixed size, and leaves at a fixed rate. If the bucket is full, the extra is dropped. See `LeakyBucket.java`.

**Is the UDP loss on the Sockets page real?**
No. The sockets are real, but data is hardly ever lost inside one laptop, so the program skips some datagrams on purpose.

## Graphs to make for the report

- **Loss against noise:** run the experiment on the Measure page. Say that this one is simulated.
- **Resends against distance:** use two laptops at 25, 50, 100, 200 and 300 cm. Set the distance slider, send the same message 5 times at each, then open **History** and choose **Real sound** for the graph and the CSV file.
- **Speed against packet size:** repeat with 4, 8, 16 and 32 letters per packet.

## Read these files before the viva

`Crc16.java`, `Frame.java`, `Modem.java` and `Station.java`. Together they are the whole idea. Then read `BellmanFord.java`, `LeakyBucket.java` and `Sockets.java`, which match your lab programs.
