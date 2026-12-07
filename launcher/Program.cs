using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

class Program
{
    const int Port = 43172;
    const int MaxConnections = 32;
    const int MaxHeaderBytes = 16384;
    const int HeaderDeadlineMilliseconds = 5000;
    static readonly SemaphoreSlim requestSlots = new SemaphoreSlim(MaxConnections);
    static string root;

    static int Main(string[] args)
    {
        try
        {
            root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "dist");
            if (!File.Exists(Path.Combine(root, "index.html")))
                throw new Exception("The dist folder is missing. Keep this executable next to the app's dist folder.");

            string url = "http://127.0.0.1:" + Port + "/";
            var listener = new TcpListener(IPAddress.Loopback, Port);
            listener.ExclusiveAddressUse = true;
            try { listener.Start(MaxConnections); }
            catch (SocketException error)
            {
                if (error.SocketErrorCode != SocketError.AddressAlreadyInUse && error.SocketErrorCode != SocketError.AccessDenied)
                    throw;
                throw new Exception("PixelPress needs " + url + " to reopen your local Library. If PixelPress is already running, return to its browser tab. Otherwise, free port " + Port + " and restart PixelPress.");
            }
            Console.Title = "PixelPress - Local Server";
            Console.WriteLine("PixelPress is running at " + url);
            Console.WriteLine("Keep this window open while using the app. Close it to stop the server.");
            if (Array.IndexOf(args, "--no-browser") < 0)
            {
                try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
                catch { Console.WriteLine("Could not open your browser. Open the address above manually."); }
            }
            while (true)
            {
                var client = listener.AcceptTcpClient();
                if (!requestSlots.Wait(0))
                {
                    client.Close();
                    continue;
                }
                ThreadPool.QueueUserWorkItem(delegate
                {
                    try { Serve(client); }
                    finally { requestSlots.Release(); }
                });
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("Unable to start PixelPress: " + error.Message);
            if (Array.IndexOf(args, "--no-browser") < 0)
            {
                Console.WriteLine("Press Enter to close.");
                Console.ReadLine();
            }
            return 1;
        }
    }

    static void Serve(TcpClient client)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = HeaderDeadlineMilliseconds;
                client.SendTimeout = 10000;
                using (var stream = client.GetStream())
                {
                    // Read only a bounded HTTP header; every response closes its connection.
                    var header = new StringBuilder();
                    var elapsed = Stopwatch.StartNew();
                    while (header.Length < MaxHeaderBytes && elapsed.ElapsedMilliseconds < HeaderDeadlineMilliseconds)
                    {
                        int next = stream.ReadByte();
                        if (next < 0) return;
                        header.Append((char)next);
                        if (header.Length >= 4 && header.ToString(header.Length - 4, 4) == "\r\n\r\n") break;
                    }
                    string headers = header.ToString();
                    if (!headers.EndsWith("\r\n\r\n", StringComparison.Ordinal))
                    {
                        Reply(stream, header.Length == MaxHeaderBytes ? "431 Request Header Fields Too Large" : "408 Request Timeout", "text/plain", 0);
                        return;
                    }
                    string[] lines = headers.Split(new[] { "\r\n" }, StringSplitOptions.None);
                    string[] request = lines[0].Split(' ');
                    if (request.Length != 3 || !request[1].StartsWith("/"))
                    { Reply(stream, "400 Bad Request", "text/plain", 0); return; }
                    if (!IsLocalHost(lines))
                    { Reply(stream, "403 Forbidden", "text/plain", 0); return; }
                    bool head = request[0] == "HEAD";
                    if (request[0] != "GET" && !head)
                    { Reply(stream, "405 Method Not Allowed", "text/plain", 0); return; }
                    string path = Uri.UnescapeDataString(request[1].Split('?')[0]);
                    if (path == "/") path = "/index.html";
                    string file = Path.GetFullPath(Path.Combine(root, path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar)));
                    if (path.Contains(":") || !file.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    { Reply(stream, "403 Forbidden", "text/plain", 0); return; }
                    if (!File.Exists(file))
                    { Reply(stream, "404 Not Found", "text/plain", 0); return; }
                    using (var content = File.OpenRead(file))
                    {
                        Reply(stream, "200 OK", Mime(Path.GetExtension(file)), content.Length);
                        if (!head) content.CopyTo(stream);
                    }
                }
            }
            catch (Exception) { /* A disconnected or malformed client must not stop the server. */ }
        }
    }

    static bool IsLocalHost(string[] headers)
    {
        string host = null;
        for (int index = 1; index < headers.Length; index++)
        {
            if (!headers[index].StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) continue;
            if (host != null) return false;
            host = headers[index].Substring(5).Trim();
        }
        return String.Equals(host, "127.0.0.1:" + Port, StringComparison.OrdinalIgnoreCase)
            || String.Equals(host, "localhost:" + Port, StringComparison.OrdinalIgnoreCase);
    }

    static void Reply(Stream stream, string status, string mime, long contentLength)
    {
        byte[] header = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + "\r\nContent-Type: " + mime +
            "\r\nContent-Length: " + contentLength + "\r\nConnection: close\r\nCache-Control: no-cache" +
            "\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\n\r\n");
        stream.Write(header, 0, header.Length);
    }

    static string Mime(string extension)
    {
        switch (extension.ToLowerInvariant())
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": case ".mjs": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": case ".map": return "application/json";
            case ".webmanifest": return "application/manifest+json";
            case ".wasm": return "application/wasm";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg": case ".jpeg": return "image/jpeg";
            case ".ico": return "image/x-icon";
            case ".woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }
}
