"""The Falco classifier as the router model: one ``choice`` question per routing step."""

from falco.adk.domain import InvalidRequest

QUESTION_NAME = "route"


class ClassifierRouter:
    """Wraps anything with ``prediction(state, questions)`` (``falco.inference.Classifier``)."""

    def __init__(self, classifier):
        self.classifier = classifier

    def choose(
        self, state: str, instructions: str, options: list[str]
    ) -> tuple[dict[str, float], float]:
        question = {"type": "choice", "instructions": instructions, "options": list(options)}
        try:
            answer = self.classifier.prediction(state, {QUESTION_NAME: question})[QUESTION_NAME]
        except (ValueError, KeyError) as error:
            raise InvalidRequest(f"the router cannot score this request: {error}") from error
        return dict(answer["probability"]), float(answer["confidence"])
