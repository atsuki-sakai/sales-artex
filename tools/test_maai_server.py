"""Exercise the intraprocess media protocol without weights or external services."""

import asyncio
import json
from queue import Queue
from threading import Event
import unittest

import numpy as np
from websockets.asyncio.client import connect
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosedError

from maai_server import FRAME_BYTES, MaaiServer, decode_frame, route


class FakeModel:
    def __init__(self):
        self.result_dict_queue = Queue()
        self.reset_runtime_state()

    def reset_runtime_state(self):
        self.warmed = False

    def process(self, user, assistant):
        if self.warmed:
            self.result_dict_queue.put({"p_now": [float(user[0]), float(assistant[0])]})
        self.warmed = True


class MaaiServerTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        app = MaaiServer(FakeModel())
        self.server = await serve(
            app.handle,
            "127.0.0.1",
            0,
            process_request=route,
            origins=[None],
            max_size=FRAME_BYTES,
        )
        self.addAsyncCleanup(self.close_server)
        port = self.server.sockets[0].getsockname()[1]
        self.url = f"ws://127.0.0.1:{port}/api/maai"

    async def close_server(self):
        self.server.close()
        await self.server.wait_closed()

    def test_decode_keeps_channel_order_and_sign(self):
        frame = np.zeros(FRAME_BYTES // 2, dtype="<i2")
        frame[:4] = [-32768, 16384, 32767, -8192]
        decoded = decode_frame(frame.tobytes())
        np.testing.assert_array_equal(
            decoded[:2], [[-1.0, 0.5], [32767 / 32768, -0.25]],
        )
        self.assertEqual(decoded.dtype, np.float32)

    async def test_connection_skips_warmup_and_keeps_input_sequence(self):
        frame = np.zeros(FRAME_BYTES // 2, dtype="<i2")
        frame[:2] = [24576, 8192]
        async with connect(self.url, proxy=None) as socket:
            await socket.send(bytes(FRAME_BYTES))
            await socket.send(frame.tobytes())
            outcome = await asyncio.wait_for(socket.recv(), timeout=2)
            self.assertEqual(json.loads(outcome), {"seq": 2, "user": 0.75, "assistant": 0.25})
            await socket.send(bytes(FRAME_BYTES))
            outcome = await asyncio.wait_for(socket.recv(), timeout=2)
            self.assertEqual(json.loads(outcome), {"seq": 3, "user": 0, "assistant": 0})

    async def test_wrong_frame_is_rejected(self):
        async with connect(self.url, proxy=None) as socket:
            await socket.send(b"not a complete PCM frame")
            with self.assertRaises(ConnectionClosedError) as caught:
                await asyncio.wait_for(socket.recv(), timeout=2)
            self.assertEqual(caught.exception.rcvd.code, 1003)

    async def test_slow_inference_recovers_with_a_fresh_contiguous_window(self):
        processing, resume = Event(), Event()
        replied = asyncio.Event()
        responses = []
        frame = bytes(FRAME_BYTES)

        class SlowFirstFrame(FakeModel):
            def process(self, user, assistant):
                if not processing.is_set():
                    processing.set()
                    if not resume.wait(2):
                        raise AssertionError("input reader stalled during inference")
                super().process(user, assistant)

        class Stream:
            async def __aiter__(self):
                yield frame
                if not await asyncio.to_thread(processing.wait, 2):
                    raise AssertionError("inference did not start")
                for _ in range(7):
                    yield frame
                resume.set()
                await asyncio.wait_for(replied.wait(), 2)

            async def send(self, message):
                seq = json.loads(message)["seq"]
                responses.append(seq)
                if seq == 8:
                    replied.set()

        await MaaiServer(SlowFirstFrame()).handle(Stream())
        # Frames 2–5 were stale. Frame 6 warms a fresh encoder before 7 and 8.
        self.assertEqual(responses, [7, 8])


if __name__ == "__main__":
    unittest.main()
