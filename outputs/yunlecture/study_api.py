"""Chat Completions transport for user-configured study models."""

import json
import os
import re
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

API_KEY_ENV = "YUNLECTURE_API_KEY"
LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}


def chat_endpoint(base):
    base = base.strip()
    try:
        url = urlsplit(base)
        host = url.hostname
        port = url.port
    except ValueError as error:
        raise ValueError("API 地址格式有误，请填写服务商提供的 Base URL") from error
    if (not host or url.username is not None or port == 0 or not base.isascii()
            or any(char.isspace() or not char.isprintable() or char in "\\?#" for char in base)):
        raise ValueError("请填写有效的 API 地址，密钥请填在独立的 API 密钥栏")
    if url.scheme != "https" and not (url.scheme == "http" and host in LOOPBACK_HOSTS):
        raise ValueError("远程 API 地址须使用 HTTPS，本机地址可使用 HTTP")
    path = url.path.rstrip("/")
    if not path.endswith("/chat/completions"):
        path += "/chat/completions"
    return url._replace(path=path).geturl()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request_completion(endpoint, model, messages):
    key = os.environ.get(API_KEY_ENV, "").strip()
    if not all(33 <= ord(char) <= 126 for char in key):
        raise ValueError("API 密钥格式有误，请重新粘贴服务商提供的密钥")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    body = {"model": model, "messages": messages, "stream": False}
    request = Request(endpoint, json.dumps(body, ensure_ascii=False).encode("utf-8"), headers)
    handlers = [NoRedirect()]
    if urlsplit(endpoint).hostname in LOOPBACK_HOSTS:
        handlers.append(ProxyHandler({}))
    try:
        with build_opener(*handlers).open(request, timeout=600) as response:
            envelope = json.load(response)
        choice = envelope["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ValueError("API 模型输出达到长度上限，请减少题数或缩短时段")
        message = choice["message"]
        if message.get("refusal") or choice.get("finish_reason") == "content_filter":
            raise ValueError("API 模型拒绝了本次生成，请检查资料或更换模型")
        content = message["content"]
        if not isinstance(content, str):
            raise TypeError("Expected text from Chat Completions")
    except HTTPError as error:
        guidance = {
            400: "请检查模型名称和接口兼容性，也可缩短教辅时段",
            401: "请检查 API 密钥",
            402: "请检查 API 账户额度",
            403: "请检查密钥的模型使用权限",
            404: "请检查 API 地址和模型名称",
            429: "请检查 API 额度，或稍后重试",
        }
        detail = ("请直接填写最终的 API 地址" if 300 <= error.code < 400
                  else guidance.get(error.code, "请检查服务状态后重试"))
        error.close()
        raise ValueError(f"自定义 API 返回 HTTP {error.code}。{detail}") from error
    except (OSError, HTTPException) as error:
        raise ValueError("无法连接自定义 API，请检查地址、网络、HTTPS 证书或服务状态") from error
    except (AttributeError, IndexError, KeyError, TypeError, json.JSONDecodeError, UnicodeError) as error:
        raise ValueError("API 响应格式有误，请检查接口是否兼容 Chat Completions") from error
    content = content.strip()
    fenced = re.fullmatch(r"```(?:json)?[^\S\n]*\n(.*?)\n[^\S\n]*```", content, re.IGNORECASE | re.DOTALL)
    try:
        return json.loads(fenced[1] if fenced else content)
    except json.JSONDecodeError as error:
        raise ValueError("API 模型返回的教辅格式有误，请重新生成或更换模型") from error
