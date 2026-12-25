# pip install python-telegram-bot requests
import os, requests
from telegram.ext import Application, CommandHandler

async def redeem(update, context):
    if not context.args:
        return await update.message.reply_text("Usage: /redeem YOUR-KEY")
    r = requests.post(os.environ["SITE_URL"] + "/api/bot/redeem",
        headers={"x-secret": os.environ["BOT_SECRET"]},
        json={"key": context.args[0], "userId": update.effective_user.id}, timeout=10)
    # Unlock your bot feature for this user when r.ok
    await update.message.reply_text("Key activated!" if r.ok else r.json().get("error", "Failed"))

app = Application.builder().token(os.environ["BOT_TOKEN"]).build()
app.add_handler(CommandHandler("redeem", redeem))
app.run_polling()
