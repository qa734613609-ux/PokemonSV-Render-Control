/*
  SwitchSerialController

  Target board: Arduino Leonardo / Pro Micro / ATmega32U4 board
  Required library: lefmarna/NintendoSwitchControlLibrary

  Serial protocol, one command per line:
    PRESS A 120
    DOWN ZL
    UP ZL
    LSTICK 100 0
    RSTICK 0 -100
    STOP

  Stick values are -100..100. X: left negative, right positive.
  Y: up negative, down positive.
*/

#include <NintendoSwitchControlLibrary.h>

static const unsigned long BAUD_RATE = 115200;
static char lineBuffer[96];
static uint8_t lineLength = 0;
static uint16_t pressedButtons = 0;
static bool hatPressed = false;

void setup() {
  Serial.begin(BAUD_RATE);
  releaseAll();
  Serial.println(F("READY SwitchSerialController 1.0"));
}

void loop() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') {
      continue;
    }
    if (c == '\n') {
      lineBuffer[lineLength] = '\0';
      handleLine(lineBuffer);
      lineLength = 0;
      continue;
    }
    if (lineLength < sizeof(lineBuffer) - 1) {
      lineBuffer[lineLength++] = c;
    } else {
      lineLength = 0;
      Serial.println(F("ERR line too long"));
    }
  }
}

void handleLine(char* line) {
  trim(line);
  if (line[0] == '\0') {
    return;
  }

  char* cmd = strtok(line, " \t");
  if (!cmd) {
    return;
  }
  uppercase(cmd);

  if (strcmp(cmd, "STOP") == 0) {
    releaseAll();
    Serial.println(F("OK STOP"));
    return;
  }

  if (strcmp(cmd, "PRESS") == 0) {
    char* buttonName = strtok(NULL, " \t");
    char* msText = strtok(NULL, " \t");
    unsigned long holdMs = msText ? strtoul(msText, NULL, 10) : 120;
    if (!buttonName) {
      Serial.println(F("ERR PRESS needs button"));
      return;
    }
    pressNamed(buttonName);
    delay(holdMs);
    releaseNamed(buttonName);
    Serial.println(F("OK PRESS"));
    return;
  }

  if (strcmp(cmd, "DOWN") == 0) {
    char* buttonName = strtok(NULL, " \t");
    if (!buttonName) {
      Serial.println(F("ERR DOWN needs button"));
      return;
    }
    pressNamed(buttonName);
    Serial.println(F("OK DOWN"));
    return;
  }

  if (strcmp(cmd, "UP") == 0) {
    char* buttonName = strtok(NULL, " \t");
    if (!buttonName) {
      Serial.println(F("ERR UP needs button"));
      return;
    }
    releaseNamed(buttonName);
    Serial.println(F("OK UP"));
    return;
  }

  if (strcmp(cmd, "LSTICK") == 0 || strcmp(cmd, "RSTICK") == 0) {
    char* xText = strtok(NULL, " \t");
    char* yText = strtok(NULL, " \t");
    if (!xText || !yText) {
      Serial.println(F("ERR STICK needs x y"));
      return;
    }

    uint8_t x = percentToAxis(atoi(xText));
    uint8_t y = percentToAxis(atoi(yText));
    if (strcmp(cmd, "LSTICK") == 0) {
      SwitchControlLibrary().moveLeftStick(x, y);
    } else {
      SwitchControlLibrary().moveRightStick(x, y);
    }
    SwitchControlLibrary().sendReport();
    Serial.println(F("OK STICK"));
    return;
  }

  Serial.print(F("ERR unknown command "));
  Serial.println(cmd);
}

void pressNamed(char* name) {
  uppercase(name);
  int hat = hatFromName(name);
  if (hat >= 0) {
    SwitchControlLibrary().pressHatButton((uint8_t)hat);
    hatPressed = true;
    SwitchControlLibrary().sendReport();
    return;
  }

  uint16_t button = buttonFromName(name);
  if (button == 0) {
    Serial.println(F("ERR unknown button"));
    return;
  }
  pressedButtons |= button;
  SwitchControlLibrary().pressButton(button);
  SwitchControlLibrary().sendReport();
}

void releaseNamed(char* name) {
  uppercase(name);
  int hat = hatFromName(name);
  if (hat >= 0) {
    SwitchControlLibrary().releaseHatButton();
    hatPressed = false;
    SwitchControlLibrary().sendReport();
    return;
  }

  uint16_t button = buttonFromName(name);
  if (button == 0) {
    Serial.println(F("ERR unknown button"));
    return;
  }
  pressedButtons &= (button ^ 0xffff);
  SwitchControlLibrary().releaseButton(button);
  SwitchControlLibrary().sendReport();
}

uint16_t buttonFromName(const char* name) {
  if (strcmp(name, "A") == 0) return Button::A;
  if (strcmp(name, "B") == 0) return Button::B;
  if (strcmp(name, "X") == 0) return Button::X;
  if (strcmp(name, "Y") == 0) return Button::Y;
  if (strcmp(name, "L") == 0) return Button::L;
  if (strcmp(name, "R") == 0) return Button::R;
  if (strcmp(name, "ZL") == 0) return Button::ZL;
  if (strcmp(name, "ZR") == 0) return Button::ZR;
  if (strcmp(name, "PLUS") == 0) return Button::PLUS;
  if (strcmp(name, "MINUS") == 0) return Button::MINUS;
  if (strcmp(name, "HOME") == 0) return Button::HOME;
  if (strcmp(name, "CAPTURE") == 0) return Button::CAPTURE;
  if (strcmp(name, "LCLICK") == 0) return Button::LCLICK;
  if (strcmp(name, "RCLICK") == 0) return Button::RCLICK;
  return 0;
}

int hatFromName(const char* name) {
  if (strcmp(name, "DUP") == 0) return Hat::UP;
  if (strcmp(name, "DDOWN") == 0) return Hat::DOWN;
  if (strcmp(name, "DLEFT") == 0) return Hat::LEFT;
  if (strcmp(name, "DRIGHT") == 0) return Hat::RIGHT;
  return -1;
}

uint8_t percentToAxis(int value) {
  if (value < -100) value = -100;
  if (value > 100) value = 100;
  long scaled = map(value, -100, 100, 0, 255);
  if (scaled < 0) scaled = 0;
  if (scaled > 255) scaled = 255;
  return (uint8_t)scaled;
}

void releaseAll() {
  if (pressedButtons != 0) {
    SwitchControlLibrary().releaseButton(pressedButtons);
    pressedButtons = 0;
  }
  if (hatPressed) {
    SwitchControlLibrary().releaseHatButton();
    hatPressed = false;
  }
  SwitchControlLibrary().moveLeftStick(Stick::NEUTRAL, Stick::NEUTRAL);
  SwitchControlLibrary().moveRightStick(Stick::NEUTRAL, Stick::NEUTRAL);
  SwitchControlLibrary().sendReport();
}

void trim(char* text) {
  char* start = text;
  while (*start == ' ' || *start == '\t') {
    start++;
  }
  if (start != text) {
    memmove(text, start, strlen(start) + 1);
  }
  int len = strlen(text);
  while (len > 0 && (text[len - 1] == ' ' || text[len - 1] == '\t')) {
    text[--len] = '\0';
  }
}

void uppercase(char* text) {
  for (char* p = text; *p; ++p) {
    if (*p >= 'a' && *p <= 'z') {
      *p = *p - 32;
    }
  }
}
