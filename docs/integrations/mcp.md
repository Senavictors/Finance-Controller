---
estado: real
fonte: src/app/api/mcp/route.ts, src/server/modules/tools/ (task FC2-EX-01); decisões em ADR-025 e ADR-033
ultima-revisao: FC2-EX-01 2026-12-23
---

# MCP (conector do Claude)

Endpoint `POST /api/mcp`: Streamable HTTP sem estado (cada POST devolve um JSON), JSON-RPC 2.0. `GET` e `DELETE` respondem 405. Versões aceitas: `2025-11-25`, `2025-06-18`, `2025-03-26`.

## Autenticação
`Authorization: Bearer <MCP_TOKEN>`, ou o token nos cabeçalhos `X-Auth-Token` ou `X-Api-Key` (com ou sem o prefixo `Bearer `), porque a tela de conector personalizado do Claude só oferece nomes de cabeçalho de uma lista aprovada. Sem a variável, ou com token diferente, a resposta é 401 (comparação em tempo constante; `src/server/auth/secrets.ts`). O proxy (`src/proxy.ts`) aplica a mesma checagem antes do handler. O usuário das tools é o único dono cadastrado.

## Variáveis
| Variável | Uso |
|---|---|
| `MCP_TOKEN` | Segredo do conector (gere um valor longo e aleatório) |
| `MCP_WRITE_ENABLED` | `true` publica as tools de escrita; qualquer outro valor deixa só leitura |

## Tools
| Tool | Tipo | O que faz |
|---|---|---|
| `resumo_financeiro` | leitura | Totais, mês a mês, categorias, contas, maiores gastos e diagnóstico do período |
| `listar_lancamentos` | leitura | Lançamentos do período com filtro por conta, categoria e texto |
| `listar_contas_e_categorias` | leitura | Nomes válidos para usar na importação |
| `importar_lancamentos` | escrita | Grava um lote normalizado (ver [`../domain/imports.md`](../domain/imports.md)); aceita `dryRun` |
| `atualizar_lancamento` | escrita | Corrige categoria, descrição, valor, data ou situação |
| `excluir_lancamento` | escrita, destrutiva | Apaga um lançamento |

Erros de regra voltam como resultado da tool com `isError: true` e mensagem em português; erro interno vira "Falha ao executar a tool." (sem detalhe).

## Como ligar no Claude
1. Em produção, defina `MCP_TOKEN` e `MCP_WRITE_ENABLED=true`.
2. No Claude: Configurações > Conectores > Adicionar conector personalizado.
3. URL: `https://<seu-dominio>/api/mcp`.
4. Método de login: "Sem login". Em "Adicionar cabeçalho extra", escolha `x-auth-token` e cole o valor de `MCP_TOKEN`.
5. Peça ao Claude: "liste minhas contas e categorias no Finance Controller" para testar.

## Limites
Corpo de até 4 MB; até 2000 lançamentos por lote; até 20 mensagens por lote JSON-RPC.
