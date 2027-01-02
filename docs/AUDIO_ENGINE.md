# Audio engine development and hardware verification

## Current integration

`apps/studio/src/audio/engine.ts` owns the Web Audio graph, capture lifecycle, mixer strips,
meters and recording taps. `Studio` coordinates engine startup and shutdown with recorders and the
audio engineer. `capabilities.ts` defines the capture lifecycle contract, capability metadata and
channel routing validation. The browser engine implements this contract. A native backend would
also need to implement the mixer and output-tap integration currently provided by `AudioEngine`.

The browser reports the number of channels it actually exposes when available. If it omits that
setting, the engine assumes stereo. The active performance profile caps the number of strips at
2, 4 or 8. The sample rate displayed is the AudioContext rate. Neither value proves the physical
interface's complete capabilities. Each strip can select any exposed capture channel. Multiple
strips may select the same channel, which can increase the mix level. Routing resets on restart.

An unexpected ended input stops local recordings and closes the audio engine. Reconnect the device,
refresh device selection and start the engine explicitly. Device list changes refresh the list.
Automatic reconnection is not implemented.

## XR18 verification on hardware

1. Connect the XR18 over USB and install the appropriate vendor driver for the operating system.
   Configure the console's USB routing for the desired direct outputs. Record the OS, driver,
   firmware, sample rate and routing configuration.
2. In the studio, show device names, select the interface and start live input with monitoring off.
   Record the channel count and AudioContext rate shown in the Audio tab. A stereo result is a
   browser limitation and does not verify 18-channel capture.
3. Send a known signal to one console input at a time. Observe the corresponding strip and record
   its channel tap. Repeat for every channel the backend exposes. Check that other strips remain
   silent and verify the saved recordings. Change a strip's capture channel and repeat.
4. Test unplugging during a disposable recording. Confirm the recording is finalized and the engine
   reports disconnection. Reconnect, select the device and restart. Test monitoring separately
   at a low level with headphones.
5. A future native backend must repeat the isolation test for channels 1–18, verify negotiated buffer
   sizes and sample rates, and document the exact configuration before claiming XR18 support.

No physical XR18 test has been performed for this milestone.
