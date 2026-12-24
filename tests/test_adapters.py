import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from digest.adapters import NativeModels, history_text


class HistoryTests(unittest.TestCase):
    def test_bare_and_wrapped_chains(self):
        chain = [None, {'type': 'Plain', 'text': '通知'}, {'type': 'at', 'user_id': 12},
                 {'type': 'reply', 'text': '明天'}, {'type': 'image', 'url': 'private'}]
        for content in (chain, {'message': chain}):
            self.assertEqual(history_text(content), '通知@12[引用] 明天[image]')

    def test_unusable_records(self):
        for value in (None, {}, 'bad', {'message': 'bad'}, [False, {'type': 'plain', 'text': {}}]):
            self.assertEqual(history_text(value), '')


class GenerationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.call = AsyncMock()
        self.adapter = NativeModels(SimpleNamespace(llm_generate=self.call))
        self.policy = {'providers': [SimpleNamespace(provider_config={'id': key})
                                     for key in ['first', 'second', 'last']], 'retries': 2}

    async def test_public_sdk_fallback(self):
        self.call.side_effect = [RuntimeError('private'), SimpleNamespace(role='err', completion_text='error'),
                                 SimpleNamespace(role='assistant', completion_text='ok')]
        result = await self.adapter.generate(self.policy, 'data', 'rules')
        self.assertEqual(result, ('ok', 'last'))
        for call, key in zip(self.call.await_args_list, ['first', 'second', 'last'], strict=True):
            self.assertEqual(call.kwargs, dict(chat_provider_id=key, prompt='data', system_prompt='rules',
                                               tools=None, request_max_retries=2))

    async def test_cancel_and_tool_requests_stop_fallback(self):
        self.call.side_effect = asyncio.CancelledError()
        with self.assertRaises(asyncio.CancelledError):
            await self.adapter.generate(self.policy, 'data', 'rules')
        self.call.assert_awaited_once()
        self.call.reset_mock(side_effect=True)
        self.call.return_value = SimpleNamespace(role='assistant', completion_text='ok', tools_call_name=['send'])
        with self.assertRaisesRegex(RuntimeError, '工具'):
            await self.adapter.generate(self.policy, 'data', 'rules')
        self.call.assert_awaited_once()

    async def test_empty_or_failed_results_never_leak_provider_errors(self):
        self.call.side_effect = [None, SimpleNamespace(role='assistant', completion_text='  '),
                                 RuntimeError('private')]
        with self.assertRaisesRegex(RuntimeError, '未返回可用结果') as caught:
            await self.adapter.generate(self.policy, 'data', 'rules')
        self.assertNotIn('private', str(caught.exception))
