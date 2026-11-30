# /// script
# requires-python = ">=3.10"
# dependencies = [
#     "maai==0.2.28",
#     "numpy>=1.26,<3",
#     "websockets==15.0.1",
# ]
# ///
"""Serve MaAI turn probabilities to the local sales conversation service."""

import argparse
import asyncio
from contextlib import suppress
from http import HTTPStatus
import json
import logging
import math
from queue import Empty

import numpy as np
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

FRAME_RATE = 12.5
SAMPLES_PER_CHANNEL = 1280
FRAME_BYTES = SAMPLES_PER_CHANNEL * 2 * 2


def decode_frame(message):
    if not isinstance(message, bytes) or len(message) != FRAME_BYTES:
        raise ValueError("expected 5120 bytes of stereo PCM16")
    samples = np.frombuffer(message, dtype="<i2").reshape(-1, 2)
    return samples.astype(np.float32) / 32768.0


def predict(model, samples):
    model.process(samples[:, 0], samples[:, 1])
    # MaAI can skip its first Mimi output. get_result() would block in that case.
    try:
        result = model.result_dict_queue.get_nowait()
    except Empty:
        return None
    user, assistant = (float(value) for value in result["p_now"])
    if not all(math.isfinite(value) and 0 <= value <= 1 for value in (user, assistant)):
        raise ValueError("MaAI returned invalid turn probabilities")
    return user, assistant


def load_model():
    import torch
    from maai import Maai, MaaiInput

    # One call supplies an 80 ms frame at a time. Large CPU thread pools
    # contend with the browser and can make predictions several frames late.
    torch.set_num_threads(1)
    model = Maai(
        mode="vap",
        lang="jp_kyoto",
        mc=False,
        model_type="normal-ver2",
        frame_rate=FRAME_RATE,
        audio_ch1=MaaiInput.Chunk(),
        audio_ch2=MaaiInput.Chunk(),
        device="cpu",
        mimi_onnx_cpu_intra_threads=1,
    )
    silence = np.zeros((SAMPLES_PER_CHANNEL, 2), dtype=np.float32)
    for _ in range(4):
        if predict(model, silence) is not None:
            model.reset_runtime_state()
            return model
    raise RuntimeError("MaAI warmup produced no prediction")


def route(connection, request):
    if request.path == "/healthz":
        return connection.respond(HTTPStatus.OK, "ready\n")
    if request.path != "/api/maai":
        return connection.respond(HTTPStatus.NOT_FOUND, "not found\n")
    return None


class MaaiServer:
    def __init__(self, model):
        self.model = model
        self.active = False

    async def handle(self, socket):
        if self.active:
            await socket.close(1013, "MaAI is already in use")
            return
        self.active = True
        try:
            # A fresh encoder cache for each call avoids carrying audio across clients.
            await asyncio.to_thread(self.model.reset_runtime_state)
            # Keep at most 320 ms of queued audio when inference falls behind.
            frames = asyncio.Queue(maxsize=4)
            reader = asyncio.create_task(self.read_frames(socket, frames))
            try:
                previous_seq = 0
                while (frame := await frames.get()) is not None:
                    seq, samples = frame
                    if seq != previous_seq + 1:
                        # The encoder's history assumes a continuous waveform.
                        await asyncio.to_thread(self.model.reset_runtime_state)
                    previous_seq = seq
                    prediction = await asyncio.to_thread(predict, self.model, samples)
                    if prediction is not None:
                        user, assistant = prediction
                        await socket.send(json.dumps({"seq": seq, "user": user, "assistant": assistant}))
            finally:
                reader.cancel()
                with suppress(asyncio.CancelledError):
                    await reader
        except ConnectionClosed:
            pass
        except Exception:
            logging.exception("MaAI inference failed")
            await socket.close(1011, "MaAI inference failed")
        finally:
            # Drop the call's cache even if no new connection follows.
            try:
                await asyncio.to_thread(self.model.reset_runtime_state)
            finally:
                self.active = False

    @staticmethod
    async def read_frames(socket, frames):
        seq = 0
        try:
            async for message in socket:
                try:
                    samples = decode_frame(message)
                except ValueError as error:
                    await socket.close(1003, str(error))
                    return
                seq += 1
                if frames.full():
                    while not frames.empty():
                        frames.get_nowait()
                frames.put_nowait((seq, samples))
        finally:
            while not frames.empty():
                frames.get_nowait()
            frames.put_nowait(None)


async def main(port):
    logging.info("Loading the local MaAI model")
    server = MaaiServer(await asyncio.to_thread(load_model))
    async with serve(
        server.handle,
        "127.0.0.1",
        port,
        process_request=route,
        origins=[None],
        compression=None,
        max_size=FRAME_BYTES,
        max_queue=4,
        ping_interval=10,
        ping_timeout=5,
    ) as listener:
        logging.info("MaAI ready at 127.0.0.1:%d", port)
        await listener.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8790)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        asyncio.run(main(args.port))
    except KeyboardInterrupt:
        pass
