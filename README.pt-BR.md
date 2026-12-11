<div align="center">

# 🌐 OpenBGP

**Automação visual de BGP para os seus servidores.**
Defina no painel o que quer anunciar. Um agente leve na VPS faz o resto, com segurança.

[English](README.md) · [Português (Brasil)](README.pt-BR.md)

</div>

---

## ✨ O que é o OpenBGP?

Rodar BGP numa VPS normalmente significa instalar o BIRD, escrever a configuração na mão, montar filtros de prefixo e torcer pra não vazar rota. O **OpenBGP** transforma isso num fluxo visual:

1. Escolha a VPS (agrupada por localização) no painel.
2. Diga qual prefixo quer anunciar e quais communities anexar.
3. Aperte **Enter**. O agente na VPS instala, configura, valida e aplica tudo, e faz rollback automático se algo der errado.

Foi pensado para que **provedores de nuvem possam adotar**: embutir o painel (ou só a API), incluir o agente na imagem padrão e deixar o cliente vincular a VPS sem configuração manual.

## 🧩 Como funciona

- 🔌 **Nenhuma porta aberta na VPS.** O agente só faz conexões HTTPS de *saída* para o painel.
- 🎟️ **Token de enroll de uso único** entregue via `cloud-init`. Sem token ou credencial, o serviço do agente fica inativo.
- 📜 **Declarativo.** O painel guarda o *estado desejado* (com número de revisão); o agente reporta o *estado real*.
- 🛡️ **Seguro por padrão.** Gera → valida (`bird -p`) → aplica com `configure timeout` → health check → confirma. Se falhar, volta atrás.

## 🗂️ Estrutura

| Pasta | Conteúdo |
|---|---|
| [`server/`](server/) | Tudo que roda na VPS: agente em Go, templates do BIRD, instalador, `cloud-init`, systemd |
| [`web/`](web/) | Painel e API `/api/v1` (Next.js + TypeScript) |
| [`web/languages/`](web/languages/) | Arquivos de tradução: coloque um novo `.json` e ele aparece no painel |
| [`docs/`](docs/) | Arquitetura, segurança e guias de contribuição |

## 🌍 Idiomas

O painel é totalmente traduzível. Inglês (`en`) é o padrão e o fallback; português (`pt-BR`) já vem incluso. Para adicionar um idioma, veja [docs/adding-a-language.md](docs/adding-a-language.md).

## 🔒 Segurança

Erros de BGP afetam a internet de verdade, então segurança é um recurso central. Encontrou uma vulnerabilidade? Leia o [SECURITY.md](SECURITY.md) e **não** abra uma issue pública.

## 🤝 Contribuindo

Toda contribuição é bem-vinda: código, documentação, traduções e relatos de bugs. Comece pelo [CONTRIBUTING.md](CONTRIBUTING.md).

## 📜 Licença

Código sob [Apache License 2.0](LICENSE). O nome e o logo **OpenBGP** seguem o [TRADEMARKS.md](TRADEMARKS.md).
