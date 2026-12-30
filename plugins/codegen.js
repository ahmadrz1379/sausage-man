// More languages in the Code dialog: Go, PHP, C#, Java.
// Snippets cover method, URL, headers and text bodies; file uploads are left to you.
const q = JSON.stringify;
const note = p => (p.form.length || p.binary ? '// add your file or form upload here\n' : '');
const phpString = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

SM.addCodeLanguage('Go', p => `${note(p)}package main

import (
	"fmt"
	"io"
	"net/http"
	"strings"
)

func main() {
	req, err := http.NewRequest(${q(p.method)}, ${q(p.url)}, strings.NewReader(${q(p.data || '')}))
	if err != nil {
		panic(err)
	}
${p.headers.map(([k, v]) => `\treq.Header.Set(${q(k)}, ${q(v)})\n`).join('')}	res, err := http.DefaultClient.Do(req)
	if err != nil {
		panic(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	fmt.Println(res.Status, string(body))
}`);

SM.addCodeLanguage('PHP', p => `<?php
${note(p)}$curl = curl_init(${phpString(p.url)});
curl_setopt_array($curl, [
    CURLOPT_CUSTOMREQUEST => ${phpString(p.method)},
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [${p.headers.map(([k, v]) => phpString(`${k}: ${v}`)).join(', ')}],${p.data !== null ? `\n    CURLOPT_POSTFIELDS => ${phpString(p.data)},` : ''}
]);
echo curl_exec($curl);`);

SM.addCodeLanguage('C#', p => {
  const content = p.headers.find(h => h[0].toLowerCase() === 'content-type');
  return `${note(p)}using var client = new HttpClient();
using var request = new HttpRequestMessage(new HttpMethod(${q(p.method)}), ${q(p.url)});
${p.data !== null ? `request.Content = new StringContent(${q(p.data)});\n${content ? `request.Content.Headers.Remove("Content-Type");\nrequest.Content.Headers.TryAddWithoutValidation("Content-Type", ${q(content[1])});\n` : ''}` : ''}${p.headers.filter(h => h !== content).map(([k, v]) => `request.Headers.TryAddWithoutValidation(${q(k)}, ${q(v)});\n`).join('')}using var response = await client.SendAsync(request);
Console.WriteLine(await response.Content.ReadAsStringAsync());`;
});

SM.addCodeLanguage('Java', p => `${note(p)}var request = java.net.http.HttpRequest.newBuilder(java.net.URI.create(${q(p.url)}))
    .method(${q(p.method)}, ${p.data !== null ? `java.net.http.HttpRequest.BodyPublishers.ofString(${q(p.data)})` : 'java.net.http.HttpRequest.BodyPublishers.noBody()'})
${p.headers.map(([k, v]) => `    .header(${q(k)}, ${q(v)})\n`).join('')}    .build();
var response = java.net.http.HttpClient.newHttpClient()
    .send(request, java.net.http.HttpResponse.BodyHandlers.ofString());
System.out.println(response.body());`);
