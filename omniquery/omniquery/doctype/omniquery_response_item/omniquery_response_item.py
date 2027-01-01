from frappe.model.document import Document

from omniquery.services.answer_words import answer_in_words


class OmniQueryResponseItem(Document):
	@property
	def answer(self):
		return answer_in_words(self)
